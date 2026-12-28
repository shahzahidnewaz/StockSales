CREATE TYPE user_role  AS ENUM ('ADMIN','SALES_STAFF','STORE_STAFF');
CREATE TYPE po_status  AS ENUM ('DRAFT','ORDERED','RECEIVED','CANCELLED');
CREATE TYPE inv_status AS ENUM ('DRAFT','CONFIRMED','CANCELLED');
CREATE TYPE pay_method AS ENUM ('CASH','CARD','MOBILE_BANKING');
CREATE TYPE move_type  AS ENUM ('RECEIPT','SALE','RETURN','ADJUSTMENT');
CREATE TYPE adj_reason AS ENUM ('DAMAGED','LOST','MISCOUNT','FOUND');
CREATE TYPE item_cond  AS ENUM ('RESELLABLE','DAMAGED');

CREATE TABLE users (
    id            BIGSERIAL    PRIMARY KEY,
    full_name     VARCHAR(120) NOT NULL,
    username      VARCHAR(40)  NOT NULL,
    email         VARCHAR(254) NOT NULL,
    password_hash TEXT         NOT NULL,
    role          user_role    NOT NULL,
    is_active     BOOLEAN      NOT NULL DEFAULT TRUE,
    must_reset_pw BOOLEAN      NOT NULL DEFAULT TRUE,
    failed_logins SMALLINT     NOT NULL DEFAULT 0,
    locked_until  TIMESTAMPTZ  NULL,
    created_at    TIMESTAMPTZ  NOT NULL DEFAULT now(),
    updated_at    TIMESTAMPTZ  NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX users_username_ci ON users (lower(username));
CREATE UNIQUE INDEX users_email_ci    ON users (lower(email));

CREATE TABLE categories (
    id          SERIAL       PRIMARY KEY,
    name        VARCHAR(80)  NOT NULL,
    description VARCHAR(255) NULL,
    is_active   BOOLEAN      NOT NULL DEFAULT TRUE,
    created_at  TIMESTAMPTZ  NOT NULL DEFAULT now(),
    updated_at  TIMESTAMPTZ  NOT NULL DEFAULT now(),
    created_by  BIGINT       NOT NULL REFERENCES users(id)
);

CREATE UNIQUE INDEX categories_name_ci ON categories (lower(name));

CREATE TABLE products (
    id             BIGSERIAL     PRIMARY KEY,
    sku            VARCHAR(40)   NOT NULL,
    name           VARCHAR(120)  NOT NULL,
    category_id    INTEGER       NOT NULL REFERENCES categories(id) ON DELETE RESTRICT,
    purchase_price NUMERIC(12,2) NOT NULL CHECK (purchase_price BETWEEN 0 AND 9999999.99),
    selling_price  NUMERIC(12,2) NOT NULL CHECK (selling_price BETWEEN 0 AND 9999999.99),
    min_stock      INTEGER       NOT NULL DEFAULT 0 CHECK (min_stock >= 0),
    stock_qty      INTEGER       NOT NULL DEFAULT 0 CHECK (stock_qty >= 0),
    is_active      BOOLEAN       NOT NULL DEFAULT TRUE,
    created_at     TIMESTAMPTZ   NOT NULL DEFAULT now(),
    updated_at     TIMESTAMPTZ   NOT NULL DEFAULT now(),
    created_by     BIGINT        NOT NULL REFERENCES users(id)
);

CREATE UNIQUE INDEX products_sku_ci ON products (lower(sku));
CREATE INDEX products_low_stock ON products (category_id) WHERE stock_qty < min_stock;

CREATE TABLE suppliers (
    id             BIGSERIAL    PRIMARY KEY,
    name           VARCHAR(120) NOT NULL,
    contact_person VARCHAR(120) NULL,
    phone          CHAR(11)     NOT NULL CHECK (phone ~ '^01[3-9][0-9]{8}$'),
    email          VARCHAR(254) NULL,
    address        VARCHAR(255) NULL,
    is_active      BOOLEAN      NOT NULL DEFAULT TRUE,
    created_at     TIMESTAMPTZ  NOT NULL DEFAULT now(),
    updated_at     TIMESTAMPTZ  NOT NULL DEFAULT now(),
    created_by     BIGINT       NOT NULL REFERENCES users(id)
);

CREATE TABLE customers (
    id         BIGSERIAL    PRIMARY KEY,
    name       VARCHAR(120) NOT NULL,
    phone      CHAR(11)     NULL UNIQUE CHECK (phone ~ '^01[3-9][0-9]{8}$'),
    email      VARCHAR(254) NULL,
    address    VARCHAR(255) NULL,
    is_walk_in BOOLEAN      NOT NULL DEFAULT FALSE,
    is_active  BOOLEAN      NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ  NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ  NOT NULL DEFAULT now(),
    CHECK (is_walk_in OR phone IS NOT NULL)
);

CREATE UNIQUE INDEX one_walk_in ON customers (is_walk_in) WHERE is_walk_in;

CREATE TABLE purchase_orders (
    id            BIGSERIAL     PRIMARY KEY,
    po_number     CHAR(14)      NOT NULL UNIQUE,
    supplier_id   BIGINT        NOT NULL REFERENCES suppliers(id) ON DELETE RESTRICT,
    status        po_status     NOT NULL DEFAULT 'DRAFT',
    order_date    DATE          NOT NULL,
    expected_date DATE          NULL,
    total         NUMERIC(12,2) NOT NULL DEFAULT 0,
    received_by   BIGINT        NULL REFERENCES users(id),
    received_at   TIMESTAMPTZ   NULL,
    created_at    TIMESTAMPTZ   NOT NULL DEFAULT now(),
    updated_at    TIMESTAMPTZ   NOT NULL DEFAULT now(),
    created_by    BIGINT        NOT NULL REFERENCES users(id),
    CHECK ((status = 'RECEIVED') = (received_at IS NOT NULL))
);

CREATE TABLE purchase_order_lines (
    id         BIGSERIAL     PRIMARY KEY,
    po_id      BIGINT        NOT NULL REFERENCES purchase_orders(id) ON DELETE CASCADE,
    product_id BIGINT        NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
    quantity   INTEGER       NOT NULL CHECK (quantity > 0),
    unit_cost  NUMERIC(12,2) NOT NULL CHECK (unit_cost >= 0),
    line_total NUMERIC(12,2) GENERATED ALWAYS AS (quantity * unit_cost) STORED,
    UNIQUE (po_id, product_id)
);

CREATE TABLE sales_invoices (
    id             BIGSERIAL     PRIMARY KEY,
    invoice_number CHAR(15)      NULL UNIQUE,
    customer_id    BIGINT        NOT NULL REFERENCES customers(id) ON DELETE RESTRICT,
    status         inv_status    NOT NULL DEFAULT 'DRAFT',
    total          NUMERIC(12,2) NOT NULL DEFAULT 0,
    payment_method pay_method    NULL,
    confirmed_by   BIGINT        NULL REFERENCES users(id),
    confirmed_at   TIMESTAMPTZ   NULL,
    created_at     TIMESTAMPTZ   NOT NULL DEFAULT now(),
    updated_at     TIMESTAMPTZ   NOT NULL DEFAULT now(),
    created_by     BIGINT        NOT NULL REFERENCES users(id),
    CHECK ((status = 'CONFIRMED') = (invoice_number IS NOT NULL AND confirmed_at IS NOT NULL AND payment_method IS NOT NULL))
);

CREATE SEQUENCE invoice_seq;
CREATE SEQUENCE po_seq;
CREATE SEQUENCE return_seq;

CREATE TABLE sales_invoice_lines (
    id         BIGSERIAL     PRIMARY KEY,
    invoice_id BIGINT        NOT NULL REFERENCES sales_invoices(id) ON DELETE CASCADE,
    product_id BIGINT        NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
    quantity   INTEGER       NOT NULL CHECK (quantity > 0),
    unit_price NUMERIC(12,2) NOT NULL CHECK (unit_price >= 0),
    line_total NUMERIC(12,2) GENERATED ALWAYS AS (quantity * unit_price) STORED,
    UNIQUE (invoice_id, product_id)
);

CREATE TABLE sales_returns (
    id            BIGSERIAL     PRIMARY KEY,
    return_number CHAR(15)      NOT NULL UNIQUE,
    invoice_id    BIGINT        NOT NULL REFERENCES sales_invoices(id) ON DELETE RESTRICT,
    reason        VARCHAR(255)  NOT NULL,
    refund_total  NUMERIC(12,2) NOT NULL CHECK (refund_total >= 0),
    processed_by  BIGINT        NOT NULL REFERENCES users(id),
    processed_at  TIMESTAMPTZ   NOT NULL DEFAULT now()
);

CREATE TABLE sales_return_lines (
    id              BIGSERIAL     PRIMARY KEY,
    return_id       BIGINT        NOT NULL REFERENCES sales_returns(id) ON DELETE RESTRICT,
    invoice_line_id BIGINT        NOT NULL REFERENCES sales_invoice_lines(id) ON DELETE RESTRICT,
    quantity        INTEGER       NOT NULL CHECK (quantity > 0),
    condition       item_cond     NOT NULL,
    refund_amount   NUMERIC(12,2) NOT NULL CHECK (refund_amount >= 0)
);

CREATE TABLE stock_movements (
    id           BIGSERIAL    PRIMARY KEY,
    product_id   BIGINT       NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
    type         move_type    NOT NULL,
    quantity     INTEGER      NOT NULL CHECK (quantity <> 0),
    stock_before INTEGER      NOT NULL CHECK (stock_before >= 0),
    stock_after  INTEGER      NOT NULL CHECK (stock_after >= 0),
    ref_type     VARCHAR(20)  NOT NULL CHECK (ref_type IN ('PURCHASE_ORDER','SALES_INVOICE','SALES_RETURN','ADJUSTMENT')),
    ref_id       BIGINT       NOT NULL,
    reason       adj_reason   NULL,
    note         VARCHAR(255) NULL,
    user_id      BIGINT       NOT NULL REFERENCES users(id),
    created_at   TIMESTAMPTZ  NOT NULL DEFAULT now(),
    CHECK (stock_after = stock_before + quantity),
    CHECK ((type = 'ADJUSTMENT') = (reason IS NOT NULL AND note IS NOT NULL)),
    CHECK (type <> 'ADJUSTMENT' OR
            (reason IN ('DAMAGED','LOST') AND quantity < 0) OR
            (reason = 'FOUND' AND quantity > 0) OR
            (reason = 'MISCOUNT'))
);

CREATE INDEX movements_product_time ON stock_movements (product_id, created_at DESC);
CREATE INDEX movements_type_time    ON stock_movements (type, created_at DESC);

CREATE TABLE audit_log (
    id          BIGSERIAL   PRIMARY KEY,
    entity      VARCHAR(40) NOT NULL,
    entity_id   BIGINT      NOT NULL,
    action      VARCHAR(40) NOT NULL,
    before_json JSONB       NULL,
    after_json  JSONB       NULL,
    user_id     BIGINT      NOT NULL REFERENCES users(id),
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE idempotency_keys (
    user_id       BIGINT      NOT NULL REFERENCES users(id),
    key           UUID        NOT NULL,
    request_hash  CHAR(64)    NOT NULL,
    response_code SMALLINT    NULL,
    response_body JSONB       NULL,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, key)
);

CREATE TABLE refresh_tokens (
    id         BIGSERIAL   PRIMARY KEY,
    user_id    BIGINT      NOT NULL REFERENCES users(id),
    token_hash CHAR(64)    NOT NULL UNIQUE,
    expires_at TIMESTAMPTZ NOT NULL,
    revoked_at TIMESTAMPTZ NULL
);

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'stocksales_app') THEN
        GRANT USAGE ON SCHEMA public TO stocksales_app;

        GRANT SELECT, INSERT, UPDATE, DELETE ON
            users, categories, products, suppliers, customers,
            purchase_orders, purchase_order_lines,
            sales_invoices, sales_invoice_lines,
            sales_returns, sales_return_lines,
            idempotency_keys, refresh_tokens
        TO stocksales_app;

        GRANT SELECT, INSERT ON stock_movements, audit_log TO stocksales_app;
        REVOKE UPDATE, DELETE ON stock_movements, audit_log FROM stocksales_app;

        GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO stocksales_app;
    END IF;
END
$$;
