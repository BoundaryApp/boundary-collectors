#!/usr/bin/env node
import { runSourceCli } from '@boundarylabs/sqlite-source';
import twilio, { credentialsFrom } from './index.ts';

process.exitCode = await runSourceCli(twilio, process.argv.slice(2), process.env, credentialsFrom);
