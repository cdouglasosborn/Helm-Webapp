import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  DEV_OAUTH_CALLBACK_PORT,
  PROD_OAUTH_CALLBACK_PORT,
  buildAppConfig,
  resolveDefaultCallbackPort,
} from '../config.js';
import {
  resolveCallbackRedirectPort,
  resolveOAuthCallbackPort,
} from '../routes/oauth.js';

describe('OAuth callback port isolation (APO-22)', () => {
  it('resolves default callback port per environment', () => {
    assert.equal(resolveDefaultCallbackPort(undefined, 'dev', false), DEV_OAUTH_CALLBACK_PORT);
    assert.equal(resolveDefaultCallbackPort('24000', 'dev', false), 24000);
    assert.equal(resolveDefaultCallbackPort('23791', 'production', true), PROD_OAUTH_CALLBACK_PORT);
    assert.equal(resolveDefaultCallbackPort('23791', 'production', false), PROD_OAUTH_CALLBACK_PORT);
    assert.equal(resolveDefaultCallbackPort(undefined, 'staging', false), PROD_OAUTH_CALLBACK_PORT);
  });

  it('builds AppConfig with dev default 23791 and locks production to 13791', () => {
    const devCfg = buildAppConfig({ NODE_ENV: 'development', APP_BASE_URL: 'http://localhost:8080' });
    assert.equal(devCfg.appEnv, 'dev');
    assert.equal(devCfg.defaultCallbackPort, DEV_OAUTH_CALLBACK_PORT);

    const prodCfg = buildAppConfig({
      NODE_ENV: 'production',
      APP_BASE_URL: 'https://auth.helmplanner.com',
      DEFAULT_CALLBACK_PORT: '23791',
    });
    assert.equal(prodCfg.appEnv, 'production');
    assert.equal(prodCfg.defaultCallbackPort, PROD_OAUTH_CALLBACK_PORT);

    const stagingCfg = buildAppConfig({
      NODE_ENV: 'development',
      APP_ENV: 'staging',
      APP_BASE_URL: 'https://staging.helmplanner.com',
    });
    assert.equal(stagingCfg.appEnv, 'staging');
    assert.equal(stagingCfg.defaultCallbackPort, PROD_OAUTH_CALLBACK_PORT);
  });

  it('allows dev broker (localhost:8080) to target 23791 or requested port, while locking prod to 13791', () => {
    const devCfg = { isProd: false, appEnv: 'dev' as const, defaultCallbackPort: 23791 };
    assert.deepEqual(resolveOAuthCallbackPort(undefined, devCfg), { ok: true, port: 23791 });
    assert.deepEqual(resolveOAuthCallbackPort(23791, devCfg), { ok: true, port: 23791 });
    assert.deepEqual(resolveOAuthCallbackPort(13791, devCfg), { ok: true, port: 13791 });
    assert.deepEqual(resolveOAuthCallbackPort(24500, devCfg), { ok: true, port: 24500 });

    const prodCfg = { isProd: true, appEnv: 'production' as const, defaultCallbackPort: 13791 };
    assert.deepEqual(resolveOAuthCallbackPort(undefined, prodCfg), { ok: true, port: 13791 });
    assert.deepEqual(resolveOAuthCallbackPort(13791, prodCfg), { ok: true, port: 13791 });
    assert.equal(resolveOAuthCallbackPort(23791, prodCfg).ok, false);
    assert.equal(resolveOAuthCallbackPort(24500, prodCfg).ok, false);
  });

  it('resolves callback redirect port consistently for /oauth/callback and /oauth/api-key', () => {
    const prodCfg = { isProd: true, appEnv: 'production' as const, defaultCallbackPort: 13791 };
    assert.equal(resolveCallbackRedirectPort(23791, prodCfg), 13791);
    assert.equal(resolveCallbackRedirectPort(undefined, prodCfg), 13791);

    const devCfg = { isProd: false, appEnv: 'dev' as const, defaultCallbackPort: 23791 };
    assert.equal(resolveCallbackRedirectPort(23791, devCfg), 23791);
    assert.equal(resolveCallbackRedirectPort(undefined, devCfg), 23791);
    assert.equal(resolveCallbackRedirectPort(13791, devCfg), 13791);
  });
});
