// Vercel's Ignored Build Step (vercel.json's ignoreCommand): exit 1 builds the
// deployment, exit 0 skips it. Only Production is built: a Preview would need its own
// copy of the database.
import { vercelProduction } from "./vercel-env.mjs";

const { production, reason } = vercelProduction();
console.log(`${reason}: ${production ? "building" : "skipping, not Production"}.`);
process.exit(production ? 1 : 0);
