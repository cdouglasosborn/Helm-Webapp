import { createApp } from './app.js';
import { config } from './config.js';

const app = createApp();

const server = app.listen(config.port, '0.0.0.0', () => {
  console.log(
    `[helm] Server listening on port ${config.port} (env=${config.nodeEnv})`,
  );
  if (!config.stateSigningSecret) {
    console.warn(
      '[helm] WARNING: STATE_SIGNING_SECRET is not set. OAuth /start and /callback will fail until configured.',
    );
  }
});

function shutdown(signal: string): void {
  console.log(`[helm] Received ${signal}, shutting down gracefully...`);
  server.close(() => {
    process.exit(0);
  });
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
