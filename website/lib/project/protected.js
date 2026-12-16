const SECRET = [
  /(^|\/)\.env(\.[^/]*)?$/, /\.env$/, /\.(pem|key|pfx|p12|crt|cer|keystore|jks)$/, /(^|\/)id_(rsa|ed25519|ecdsa)/,
  /(^|\/)\.(npmrc|yarnrc|netrc|htpasswd)(\.yml)?$/, /(^|\/)wp-config[^/]*\.php$/, /(^|\/)(auth|credentials?|secrets?)(\.[^/]*)?\.(json|ya?ml|php|ini|txt|toml)$/,
  /(^|\/)service[-_]?account[^/]*\.json$/, /(^|\/)\.(ssh|aws|gnupg)\//, /\.(sql|sqlite|db|dump)$/,
];

const LOCKED = [
  /(^|\/)(\.git|node_modules|vendor|\.svn|\.hg)(\/|$)/,
  /(^|\/)(package\.json|package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb?|composer\.(json|lock))$/,
  /(^|\/)(\.github|\.gitlab|\.circleci|\.husky)\//, /(^|\/)(\.gitlab-ci\.yml|dockerfile|docker-compose[^/]*|vercel\.json|netlify\.toml|firebase\.json|\.htaccess|web\.config)$/,
  /(^|\/)(dist|build|out|coverage|\.next|\.cache)\//, /\.min\.(js|css)$/,
];

const RISKY = [
  [/(^|\/)[^/]*\.config\.(js|cjs|mjs|ts)$|(^|\/)(tsconfig|jsconfig)[^/]*\.json$|(^|\/)\.[^/]*rc(\.[a-z]+)?$/, 'build or tool configuration (runs during builds)'],
  [/(^|\/)(scripts|bin)\//, 'project script (can be executed)'],
  [/(auth|login|session|permission|payment|checkout|billing)/, 'authentication or payment code'],
  [/(^|\/)migrations?\//, 'database migration'],
  [/(^|\/)functions\.php$/, 'theme bootstrap file (an error here can take the site down)'],
];

const key = (rel) => rel.toLowerCase();
export const isSecretPath = (rel) => SECRET.some((re) => re.test(key(rel)));
export const writeBlockReason = (rel) => {
  if (isSecretPath(rel)) return 'secrets or sensitive configuration';
  if (LOCKED.some((re) => re.test(key(rel)))) return 'protected file (dependencies, git, deployment or generated output)';
  return null;
};
export const riskReasons = (rel) => RISKY.filter(([re]) => re.test(key(rel))).map(([, why]) => why);

const TOKEN_PATTERNS = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
  /\bAKIA[0-9A-Z]{16}\b/g, /\bsk-[A-Za-z0-9_-]{16,}/g, /\bgh[pousr]_[A-Za-z0-9]{20,}/g, /\bfigd_[A-Za-z0-9_-]{20,}/g,
  /\bAIza[0-9A-Za-z_-]{30,}/g, /\b(sk|rk|pk)_(live|test)_[A-Za-z0-9]{16,}/g, /\bxox[abpr]-[A-Za-z0-9-]{10,}/g,
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g,
];

export function redact(text) {
  let out = String(text);
  for (const re of TOKEN_PATTERNS) out = out.replace(re, '[REDACTED]');
  out = out.replace(/((?:api[_-]?key|secret|token|passw(?:or)?d|private[_-]?key)[\w-]*['"]?\s*(?:[:=]|=>|,)\s*)(['"])(?!\[REDACTED\])[^'"\r\n]{6,}\2/gi, '$1$2[REDACTED]$2');
  return out.replace(/([a-z][a-z0-9+.-]*:\/\/[^\s:/@'"]+:)[^\s@'"]+(@)/gi, '$1[REDACTED]$2');
}
