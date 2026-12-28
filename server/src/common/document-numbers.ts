import { Prisma } from '@prisma/client';

export type DocumentSequence = 'invoice_seq' | 'po_seq' | 'return_seq';

export async function nextDocumentNumber(
  tx: Prisma.TransactionClient,
  sequence: DocumentSequence,
  prefix: string,
): Promise<string> {
  const rows = await tx.$queryRaw<{ value: bigint }[]>`SELECT nextval(${sequence}::regclass) AS value`;
  const year = new Date().getFullYear();
  return `${prefix}-${year}-${String(rows[0].value).padStart(6, '0')}`;
}
