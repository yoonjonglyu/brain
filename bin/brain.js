#!/usr/bin/env node
import('./../harness/brain/bin/brain.js').catch((error)=>{console.error(error);process.exitCode=1;});
