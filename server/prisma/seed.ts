import { PrismaClient, UserRole } from '@prisma/client';
import { hash } from '@node-rs/argon2';

const prisma = new PrismaClient();

const ARGON_OPTIONS = {
  memoryCost: Number(process.env.ARGON2_MEMORY_KIB ?? 19456),
  timeCost: Number(process.env.ARGON2_ITERATIONS ?? 2),
  parallelism: Number(process.env.ARGON2_PARALLELISM ?? 1),
};

async function main() {
  const passwordHash = await hash('Passw0rd!', ARGON_OPTIONS);

  const staff = [
    { username: 'sadia', fullName: 'Sadia Rahman', email: 'sadia@stocksales.local', role: UserRole.ADMIN },
    { username: 'rafi', fullName: 'Rafi Hasan', email: 'rafi@stocksales.local', role: UserRole.SALES_STAFF },
    { username: 'nila', fullName: 'Nila Akter', email: 'nila@stocksales.local', role: UserRole.SALES_STAFF },
    { username: 'mitu', fullName: 'Mitu Islam', email: 'mitu@stocksales.local', role: UserRole.STORE_STAFF },
  ];

  let adminId = 0n;

  for (const entry of staff) {
    const user = await prisma.user.upsert({
      where: { username: entry.username },
      update: { fullName: entry.fullName, email: entry.email, role: entry.role },
      create: { ...entry, passwordHash, mustResetPw: false },
    });
    if (entry.role === UserRole.ADMIN) adminId = user.id;
  }

  const walkIn = await prisma.customer.findFirst({ where: { isWalkIn: true } });
  if (!walkIn) {
    await prisma.customer.create({
      data: { name: 'Walk-in customer', isWalkIn: true },
    });
  }

  const existingCategories = await prisma.category.count();
  if (existingCategories > 0) {
    console.log('Seed data already present; nothing more to add.');
    return;
  }

  const keyboards = await prisma.category.create({
    data: { name: 'Keyboards', description: 'Wired and wireless keyboards', createdBy: adminId },
  });
  const mice = await prisma.category.create({
    data: { name: 'Mice', description: 'Optical and laser mice', createdBy: adminId },
  });
  const monitors = await prisma.category.create({
    data: { name: 'Monitors', description: 'Desktop displays', createdBy: adminId },
  });

  await prisma.supplier.createMany({
    data: [
      {
        name: 'Tech Source BD',
        contactPerson: 'Kamrul Hasan',
        phone: '01711000001',
        email: 'sales@techsourcebd.example',
        address: 'IDB Bhaban, Agargaon, Dhaka',
        createdBy: adminId,
      },
      {
        name: 'Global Brand Pvt Ltd',
        contactPerson: 'Tanvir Ahmed',
        phone: '01811000002',
        email: 'orders@globalbrand.example',
        address: 'Panthapath, Dhaka',
        createdBy: adminId,
      },
    ],
  });

  await prisma.customer.createMany({
    data: [
      {
        name: 'Rahim Uddin',
        phone: '01911000003',
        email: 'rahim@example.com',
        address: 'Uttara Sector 7, Dhaka',
      },
      {
        name: 'Karim Traders',
        phone: '01611000004',
        email: 'karim.traders@example.com',
        address: 'Zahir Smart Tower, Dhaka',
      },
    ],
  });

  await prisma.product.createMany({
    data: [
      {
        sku: 'KB-K120',
        name: 'Logitech K120 Keyboard',
        categoryId: keyboards.id,
        purchasePrice: 700,
        sellingPrice: 950,
        minStock: 10,
        createdBy: adminId,
      },
      {
        sku: 'MS-M90',
        name: 'USB Mouse M90',
        categoryId: mice.id,
        purchasePrice: 320,
        sellingPrice: 450,
        minStock: 10,
        createdBy: adminId,
      },
      {
        sku: 'MN-22FHD',
        name: '22 inch FHD Monitor',
        categoryId: monitors.id,
        purchasePrice: 8500,
        sellingPrice: 10500,
        minStock: 5,
        createdBy: adminId,
      },
    ],
  });

  console.log('Seeded 4 staff accounts, 3 categories, 2 suppliers, 2 customers and 3 products.');
  console.log('Default password for every seeded account: Passw0rd!');
}

main()
  .catch((error) => {
    console.error(error);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
