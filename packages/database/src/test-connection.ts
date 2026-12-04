import { prisma } from "./prisma";

async function main() {
  const result = await prisma.$queryRaw<
    Array<{ connection_test: number }>
  >`SELECT 1 AS connection_test`;

  console.log("Database connection successful:", result);
}

main()
  .catch((error) => {
    console.error("Database connection failed:", error.message);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });