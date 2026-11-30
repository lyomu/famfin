import { loadEnv } from '@famfin/config';
import { createApp } from './app.factory.js';

const env = loadEnv();
const app = await createApp(env);
await app.listen(env.PORT, '0.0.0.0');
console.log(`FamFin API listening on :${env.PORT} (${env.NODE_ENV})`);
