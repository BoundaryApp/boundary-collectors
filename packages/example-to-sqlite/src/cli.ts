#!/usr/bin/env node
import { requiredInput, runSourceCli } from '@boundarylabs/sqlite-source';
import example from './index.ts';

process.exitCode = await runSourceCli(
  example,
  process.argv.slice(2),
  process.env,
  () => ({}),
  (env) => ({ export: requiredInput(env, example.manifest, 'export') })
);
