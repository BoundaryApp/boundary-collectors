#!/usr/bin/env node
import { requiredEnv, runSourceCli } from '@boundarylabs/sqlite-source';
import vapi from './index.ts';

process.exitCode = await runSourceCli(vapi, process.argv.slice(2), process.env, (env) => ({ token: requiredEnv(env, 'VAPI_API_KEY') }));
