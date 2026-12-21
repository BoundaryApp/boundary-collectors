#!/usr/bin/env node
import { requiredEnv, runSourceCli } from '@boundarylabs/sqlite-source';
import openrouter from './index.ts';

process.exitCode = await runSourceCli(openrouter, process.argv.slice(2), process.env, (env) => ({ token: requiredEnv(env, 'OPENROUTER_API_KEY') }));
