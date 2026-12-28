#!/usr/bin/env node

import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PrismaClient } from '@prisma/client';

const serverDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const migrationDir = join(serverDir, 'prisma', 'migrations', '20261201000000_init');
const sql = readFileSync(join(migrationDir, 'migration.sql'), 'utf8');

const expectedTables = [
  'users',
  'categories',
  'products',
  'suppliers',
  'customers',
  'purchase_orders',
  'purchase_order_lines',
  'sales_invoices',
  'sales_invoice_lines',
  'sales_returns',
  'sales_return_lines',
  'stock_movements',
  'audit_log',
  'idempotency_keys',
  'refresh_tokens',
];

const expectedEnums = [
  'user_role',
  'po_status',
  'inv_status',
  'pay_method',
  'move_type',
  'adj_reason',
  'item_cond',
];

const missingTables = expectedTables.filter((table) => !sql.includes(`CREATE TABLE ${table}`));
const missingEnums = expectedEnums.filter((enumName) => !sql.includes(`CREATE TYPE ${enumName}`));

if (missingTables.length > 0 || missingEnums.length > 0) {
  console.error('Migration is missing:', { missingTables, missingEnums });
  process.exit(1);
}

const prisma = new PrismaClient();
try {
  const drifted = await prisma.$queryRawUnsafe(`
    SELECT p.id, p.sku, p.stock_qty, COALESCE(SUM(m.quantity), 0) AS ledger_qty
    FROM products p
    LEFT JOIN stock_movements m ON m.product_id = p.id
    GROUP BY p.id, p.sku, p.stock_qty
    HAVING p.stock_qty <> COALESCE(SUM(m.quantity), 0)
  `);

  if (drifted.length > 0) {
    console.error('Stock does not match the movement ledger for:', drifted);
    process.exit(1);
  }

  console.log('Schema verified and every product stock equals the sum of its movements.');
} finally {
  await prisma.$disconnect();
}
