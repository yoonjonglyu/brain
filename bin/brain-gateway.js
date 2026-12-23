#!/usr/bin/env node
import('./../harness/brain/bin/brain-gateway.js').catch((error)=>{console.error(error);process.exitCode=1;});
