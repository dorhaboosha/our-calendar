// Vercel's build (vercel.json): builds the app, then, in Production only, applies the
// database migrations. They run after a successful build, so a broken build never
// touches the database; a failed migration fails the deployment, and the previous one
// keeps serving. Migrations must therefore work with the code already running.
import { execSync } from "node:child_process";
import { vercelProduction } from "./vercel-env.mjs";

function run(command) {
  console.log(`\n> ${command}`);
  execSync(command, { stdio: "inherit" });
}

run("next build");

const { production, reason } = vercelProduction();
if (production) {
  run("prisma migrate deploy");
} else {
  console.log(`\nNo migrations: ${reason}, not Production.`);
}
