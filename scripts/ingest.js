#!/usr/bin/env node
// One ingest run without the web server (for cron or a first fill).
import { build } from '../src/server.js';

const { ctx } = await build();
const r = await ctx.newsroom.ingest();
console.log(r);
