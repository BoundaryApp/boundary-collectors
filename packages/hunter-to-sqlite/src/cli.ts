#!/usr/bin/env node
import { requiredEnv, runSourceCli } from '@boundarylabs/sqlite-source';
import hunter from './index.ts';

process.exitCode = await runSourceCli(hunter, process.argv.slice(2), process.env, (env) => ({ token: requiredEnv(env, 'HUNTER_API_KEY') }));
