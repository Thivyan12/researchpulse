import "dotenv/config";
import { defineConfig } from "prisma/config";

export default defineConfig({
  schema: "prisma/schema.prisma",

  migrations: {
    path: "prisma/migrations",
  },

  datasource: {
    url: "postgresql://researchpulse_user:change_this_password@localhost:5432/researchpulse?schema=public",
  },
})