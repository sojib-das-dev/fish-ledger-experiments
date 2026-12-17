import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { OAuth2Client } from 'google-auth-library';
import { token, validToken } from './account-model.js';
import { requireValue } from './public/ledger-values.js';

const callbackPath = '/api/auth/google-callback';
const lifetime = 600;
const encode = (value) => createHash('sha256').update(value).digest('base64url');

export function googleSignIn(env = process.env, makeClient = (config) => new OAuth2Client(config)) {
  const { FISH_LEDGER_GOOGLE_CLIENT_ID: clientId, FISH_LEDGER_GOOGLE_CLIENT_SECRET: clientSecret,
    FISH_LEDGER_GOOGLE_REDIRECT_URI: redirectUri } = env;
  if (!clientId || !clientSecret || !redirectUri) return null;
  const redirect = new URL(redirectUri);
  const loopback = redirect.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(redirect.hostname);
  if ((!loopback && redirect.protocol !== 'https:') || redirect.pathname !== callbackPath ||
      redirect.search || redirect.hash || redirect.username || redirect.password) {
    throw new Error('Set FISH_LEDGER_GOOGLE_REDIRECT_URI to the app Google callback URL.');
  }
  const client = makeClient({ clientId, clientSecret, redirectUri });
  const key = createHash('sha256').update('fish-ledger-google-flow:' + clientSecret).digest();
  const cookieName = loopback ? 'fish_google_flow' : '__Secure-fish_google_flow';

  function cookie(value = '') {
    return cookieName + '=' + value + '; Path=' + callbackPath + '; HttpOnly; SameSite=Lax; Max-Age=' +
      (value ? lifetime : 0) + (loopback ? '' : '; Secure');
  }

  // The provider callback needs its own short-lived cookie. The normal session stays SameSite=Strict.
  function start(linkSession) {
    const state = token();
    const verifier = token();
    const nonce = token();
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', key, iv);
    const flow = { state, verifier, nonce, linkSession, expires: Date.now() + lifetime * 1000 };
    const encrypted = Buffer.concat([cipher.update(JSON.stringify(flow)), cipher.final()]);
    const sealed = Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString('base64url');
    const url = new URL(client.generateAuthUrl({
      scope: ['openid'], state, code_challenge: encode(verifier), code_challenge_method: 'S256', prompt: 'select_account',
    }));
    url.searchParams.set('nonce', nonce);
    return { url: url.href, cookie: cookie(sealed) };
  }

  function openFlow(cookies = '') {
    const value = cookies.split(';').map((part) => part.trim()).find((part) => part.startsWith(cookieName + '='))
      ?.slice(cookieName.length + 1);
    requireValue(value && /^[A-Za-z0-9_-]{39,1400}$/.test(value), 'Google লগইনের মেয়াদ শেষ হয়েছে।');
    try {
      const data = Buffer.from(value, 'base64url');
      const decipher = createDecipheriv('aes-256-gcm', key, data.subarray(0, 12));
      decipher.setAuthTag(data.subarray(12, 28));
      return JSON.parse(Buffer.concat([decipher.update(data.subarray(28)), decipher.final()]));
    } catch {
      requireValue(false, 'Google লগইনের অনুরোধটি সঠিক নয়।');
    }
  }

  async function finish(params, cookies) {
    const code = params.get('code');
    const flow = openFlow(cookies);
    requireValue(code && params.getAll('code').length === 1 && params.getAll('state').length === 1 &&
      params.get('state') === flow.state && flow.expires > Date.now() &&
      (!flow.linkSession || validToken(flow.linkSession)), 'Google লগইনের অনুরোধটি সঠিক নয়।');
    const { tokens } = await client.getToken({ code, codeVerifier: flow.verifier });
    const ticket = await client.verifyIdToken({ idToken: tokens.id_token, audience: clientId });
    const profile = ticket.getPayload();
    requireValue(profile && typeof profile.sub === 'string' && profile.sub.length > 0 && profile.sub.length <= 255 &&
      profile.nonce === flow.nonce, 'Google লগইনের অনুরোধটি সঠিক নয়।');
    return { subject: profile.sub, linkSession: flow.linkSession };
  }

  function acceptsOrigin(origin) {
    if (!loopback) return origin === redirect.origin;
    // The local Next.js preview proxies the API to another port on the same hostname.
    return new URL(origin).hostname === redirect.hostname && new URL(origin).protocol === 'http:';
  }

  return { start, finish, acceptsOrigin, clearCookie: cookie };
}
