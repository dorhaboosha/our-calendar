// Vercel's Ignored Build Step (vercel.json's ignoreCommand): exit 1 builds the
// deployment, exit 0 skips it. Only Production is built: a Preview would need its own
// copy of the database. A push to main counts as Production even if VERCEL_ENV isn't
// "production" here: the earlier shell test of VERCEL_ENV alone skipped main too.
const env = process.env.VERCEL_ENV ?? "";
const branch = process.env.VERCEL_GIT_COMMIT_REF ?? "";
const build = env === "production" || branch === "main";

console.log(
  `VERCEL_ENV is "${env}", branch "${branch}": ${build ? "building" : "skipping, not Production"}.`,
);
process.exit(build ? 1 : 0);
