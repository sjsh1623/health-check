#!/usr/bin/env node

const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');

// Configuration from environment variables
const TARGET_URL = process.env.HEALTH_CHECK_URL || 'https://release.morningmate.com/health.jsp';
const INTERVAL_MS = parseInt(process.env.HEALTH_CHECK_INTERVAL_MS, 10) || 1000;
const TIMEOUT_MS = parseInt(process.env.HEALTH_CHECK_TIMEOUT_MS, 10) || 5000;
const LOG_FILE = process.env.HEALTH_CHECK_LOG_FILE || path.join(__dirname, 'health-monitor.jsonl');

// Parse the target URL
const url = new URL(TARGET_URL);
const isHttps = url.protocol === 'https:';
const httpModule = isHttps ? https : http;

// Create a persistent HTTP agent with keep-alive
const agent = new (isHttps ? https.Agent : http.Agent)({
  keepAlive: true,
  keepAliveMsecs: 1000,
  maxSockets: 1,
  timeout: TIMEOUT_MS
});

// Request headers to avoid caching
const headers = {
  'Cache-Control': 'no-cache',
  'Pragma': 'no-cache',
  'Connection': 'keep-alive'
};

// Only 200 is considered success

// Statistics
let stats = {
  totalRequests: 0,
  successCount: 0,
  errorCount: 0,
  startTime: new Date()
};

/**
 * Append a log entry to the JSONL file
 */
function appendToLog(entry) {
  const line = JSON.stringify(entry) + '\n';
  fs.appendFileSync(LOG_FILE, line, 'utf8');
}

/**
 * Format duration in human-readable format
 */
function formatDuration(ms) {
  const seconds = Math.floor(ms / 1000) % 60;
  const minutes = Math.floor(ms / 60000) % 60;
  const hours = Math.floor(ms / 3600000);
  return `${hours}h ${minutes}m ${seconds}s`;
}

/**
 * Perform a single health check request
 */
function checkHealth() {
  const startTime = Date.now();
  const timestamp = new Date().toISOString();

  const options = {
    hostname: url.hostname,
    port: url.port || (isHttps ? 443 : 80),
    path: url.pathname,
    method: 'GET',
    headers: headers,
    agent: agent,
    timeout: TIMEOUT_MS
  };

  const req = httpModule.request(options, (res) => {
    const responseTime = Date.now() - startTime;
    const statusCode = res.statusCode;

    // Consume response body to free up the socket
    res.on('data', () => {});
    res.on('end', () => {
      stats.totalRequests++;

      const logEntry = {
        timestamp,
        statusCode,
        responseTimeMs: responseTime,
        error: null
      };

      if (statusCode === 200) {
        stats.successCount++;
        // 200 OK - print in blue
        console.log(`\x1b[34m[${timestamp}] OK - Status: ${statusCode} - Response: ${responseTime}ms\x1b[0m`);
      } else {
        stats.errorCount++;
        // All other statuses - print in red and log
        console.log(`\x1b[31m[${timestamp}] ERROR - Status: ${statusCode} - Response: ${responseTime}ms\x1b[0m`);
        console.log(`\x1b[31m>>> BAD STATUS DETECTED: ${statusCode} <<<\x1b[0m`);
        appendToLog(logEntry);
      }
    });
  });

  req.on('timeout', () => {
    req.destroy();
    const responseTime = Date.now() - startTime;
    stats.totalRequests++;
    stats.errorCount++;

    const logEntry = {
      timestamp,
      statusCode: null,
      responseTimeMs: responseTime,
      error: 'TIMEOUT'
    };

    console.log(`\x1b[31m[${timestamp}] ERROR - TIMEOUT after ${responseTime}ms\x1b[0m`);
    appendToLog(logEntry);
  });

  req.on('error', (err) => {
    const responseTime = Date.now() - startTime;
    stats.totalRequests++;
    stats.errorCount++;

    const logEntry = {
      timestamp,
      statusCode: null,
      responseTimeMs: responseTime,
      error: err.message || 'NETWORK_ERROR'
    };

    console.log(`\x1b[31m[${timestamp}] ERROR - ${err.message} - Response: ${responseTime}ms\x1b[0m`);
    appendToLog(logEntry);
  });

  req.end();
}

/**
 * Print final statistics on exit
 */
function printStats() {
  const duration = Date.now() - stats.startTime.getTime();
  console.log('\n----------------------------------------');
  console.log('Health Monitor Statistics:');
  console.log(`  Duration: ${formatDuration(duration)}`);
  console.log(`  Total Requests: ${stats.totalRequests}`);
  console.log(`  Successful (200): ${stats.successCount}`);
  console.log(`  Errors/Failures: ${stats.errorCount}`);
  console.log(`  Error Rate: ${stats.totalRequests > 0 ? ((stats.errorCount / stats.totalRequests) * 100).toFixed(2) : 0}%`);
  console.log(`  Log File: ${LOG_FILE}`);
  console.log('----------------------------------------');
}

// Handle graceful shutdown
process.on('SIGINT', () => {
  console.log('\n\nReceived SIGINT. Shutting down...');
  printStats();
  agent.destroy();
  process.exit(0);
});

process.on('SIGTERM', () => {
  console.log('\n\nReceived SIGTERM. Shutting down...');
  printStats();
  agent.destroy();
  process.exit(0);
});

// Main execution
console.log('========================================');
console.log('Health Check Monitor');
console.log('========================================');
console.log(`Target: ${TARGET_URL}`);
console.log(`Interval: ${INTERVAL_MS}ms`);
console.log(`Timeout: ${TIMEOUT_MS}ms`);
console.log(`Acceptable Status Code: 200`);
console.log(`Log File: ${LOG_FILE}`);
console.log('Press Ctrl+C to stop');
console.log('----------------------------------------\n');

// Run initial check immediately
checkHealth();

// Schedule recurring checks
setInterval(checkHealth, INTERVAL_MS);