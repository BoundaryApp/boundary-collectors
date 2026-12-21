#!/usr/bin/env node
import { runSourceCli } from '@boundarylabs/sqlite-source';
import unipile, { credentialsFrom } from './index.ts';

process.exitCode = await runSourceCli(unipile, process.argv.slice(2), process.env, credentialsFrom);
