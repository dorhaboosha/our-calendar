// Whether a Vercel build is Production: VERCEL_ENV says so, or the branch is main (the
// production branch). The earlier shell test of VERCEL_ENV alone skipped main too, so
// both are checked. The ignore step and the build share this, so every build that runs
// also applies the migrations: all of them use the production database.
export function vercelProduction() {
  const env = process.env.VERCEL_ENV ?? "";
  const branch = process.env.VERCEL_GIT_COMMIT_REF ?? "";
  return {
    production: env === "production" || branch === "main",
    reason: `VERCEL_ENV is "${env}", branch "${branch}"`,
  };
}
