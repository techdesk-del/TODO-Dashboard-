const fs = require('fs');
const path = require('path');
const assert = require('assert');

const root = path.resolve(__dirname, '..', '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

// 1. No hardcoded JWT secret fallback
const authLib = read('backend/lib/auth.ts');
assert(!authLib.includes('urbangaon_enterprise_jwt_secret_2026_default_key'), 'Hardcoded JWT secret must be removed');
assert(authLib.includes("process.env.NODE_ENV === 'production'"), 'Production must require JWT_SECRET');

// 2. Forgot password must not leak resetCode or resetLink in JSON response
const forgotRoute = read('app/api/auth/forgot-password/route.ts');
assert(!/return NextResponse\.json\(\{[\s\S]*?resetCode[\s\S]*?\}\)/.test(forgotRoute), 'forgot-password must not return resetCode');
assert(!/return NextResponse\.json\(\{[\s\S]*?resetLink[\s\S]*?\}\)/.test(forgotRoute), 'forgot-password must not return resetLink');
assert(forgotRoute.includes('crypto.randomInt'), 'forgot-password must use crypto.randomInt');

// 3. Git-sync must not have hardcoded sync key or accept arbitrary Authorization headers
const gitSync = read('app/api/admin/git-sync/route.ts');
assert(!gitSync.includes('urbangaon_git_sync_2026'), 'Hardcoded git-sync key must be removed');
assert(gitSync.includes('timingSafeEqual'), 'git-sync must use timingSafeEqual');

// 4. Login must not have static 123456 2FA bypass or auto-provision with attacker password
const loginRoute = read('app/api/auth/login/route.ts');
assert(!loginRoute.includes("codeTrimmed === '123456'"), 'Static CEO 2FA bypass must be removed');
assert(!loginRoute.includes("password === '123' || password === 'password123'"), 'Weak default password bypass must be removed');
assert(loginRoute.includes('crypto.randomInt'), 'Login OTP must use crypto.randomInt');

// 5. Protected routes must enforce requireAuth
for (const rel of [
  'app/api/tasks/route.ts',
  'app/api/tasks/[id]/route.ts',
  'app/api/members/leave/route.ts',
  'app/api/notifications/route.ts',
  'app/api/notifications/dispatch/route.ts',
  'app/api/audit/route.ts',
  'app/api/ai/gemini/route.ts',
  'app/api/ai/parse/route.ts',
]) {
  const src = read(rel);
  assert(src.includes('requireAuth('), `${rel} must enforce requireAuth`);
  assert(src.includes('sanitizeInput('), `${rel} must sanitize input`);
}

// 6. Rate limiting on reset-password, invitation/redeem, and AI endpoints
for (const rel of [
  'app/api/auth/reset-password/route.ts',
  'app/api/auth/invitation/redeem/route.ts',
  'app/api/ai/gemini/route.ts',
  'app/api/ai/parse/route.ts',
]) {
  const src = read(rel);
  assert(src.includes('checkRateLimit('), `${rel} must enforce checkRateLimit`);
}

// 7. CSP header in next.config.ts (production must not allow unsafe-eval)
const nextCfg = read('next.config.ts');
assert(nextCfg.includes('Content-Security-Policy'), 'next.config.ts must set Content-Security-Policy');
assert(nextCfg.includes("process.env.NODE_ENV === 'production'") && nextCfg.includes("script-src 'self' 'unsafe-inline';"), 'Production CSP must not allow unsafe-eval');

// 8. Cron, digest, overdue, and realtime routes must enforce auth/cron secret
assert(read('app/api/cron/route.ts').includes('requireCronOrAdmin('), 'cron must enforce requireCronOrAdmin');
assert(read('app/api/reminders/digest/route.ts').includes('requireCronOrAdmin('), 'digest must enforce requireCronOrAdmin');
assert(read('app/api/tasks/evaluate-overdue/route.ts').includes('hasValidCronSecret('), 'evaluate-overdue must enforce auth/cron secret');
assert(read('app/api/realtime/route.ts').includes('getAuthenticatedUser('), 'realtime SSE must require authentication');

// 9. Vulnerable xlsx package must be replaced by exceljs + zod validation present
const pkg = JSON.parse(read('package.json'));
assert(!pkg.dependencies.xlsx, 'Vulnerable xlsx package must be removed');
assert(pkg.dependencies.exceljs, 'exceljs must be installed');
assert(pkg.dependencies.zod, 'zod must be installed');

console.log('✓ All security hardening regression checks passed!');
