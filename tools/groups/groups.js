#!/usr/bin/env node
// mapscii-groups: the server for Dotpath's groups (shared positions, chat, calls, ways suggested). See README.md.
'use strict';
const path = require('path');
const childProcess = require('child_process');
const envPaths = require('env-paths');
const GroupServer = require('./GroupServer');

const paths = envPaths('mapscii');

// Sends an email by a program that reads one on its input (e.g. "sendmail -t", or msmtp), from an address
function mailBy(command, from) {
  return (to, subject, text) => new Promise((resolve, reject) => {
    const child = childProcess.spawn(command, {shell: true, stdio: ['pipe', 'ignore', 'pipe']});
    let errors = '';
    child.stderr.on('data', (d) => errors += d);
    child.on('error', reject);
    child.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`the email couldn't be sent (${errors.trim() || `exit ${code}`})`))));
    // (no line breaks in the headers: nothing can be added to them)
    const line = (t) => String(t).replace(/[\r\n]+/g, ' ');
    child.stdin.end(`From: ${line(from)}\nTo: ${line(to)}\nSubject: ${line(subject)}\nContent-Type: text/plain; charset=utf-8\n\n${text}`);
  });
}

require('yargs')
  .usage('Usage: $0 serve [--port 2960]')
  .command('serve', 'Run the groups server', (y) => y
    .option('port', {type: 'number', default: 2960})
    .option('host', {type: 'string', default: '0.0.0.0'})
    .option('folder', {type: 'string', describe: 'where the groups and accounts are kept', default: path.join(paths.data, 'groups')})
    .option('mail-command', {type: 'string', describe: 'a program that sends an email read on its input, e.g. "sendmail -t" (without: the codes are written here)'})
    .option('mail-from', {type: 'string', default: 'Dotpath <no-reply@localhost>', describe: 'the address the codes come from'})
    .option('open-accounts', {type: 'boolean', default: false, describe: 'TESTING ONLY: log in with a username alone (no email, password or code); invitations work for anyone'})
    .option('gif-key', {type: 'string', describe: 'a Tenor API key (Google Cloud), for GIFs in the chats; or the TENOR_KEY environment variable'}), async (argv) => {
    const server = new GroupServer(Object.assign({folder: argv.folder, openAccounts: argv.openAccounts, gifKey: argv.gifKey || process.env.TENOR_KEY || null},
      argv.mailCommand ? {mail: mailBy(argv.mailCommand, argv.mailFrom)} : {}));
    try {
      const port = await server.listen(argv.port, argv.host);
      console.log(`Dotpath groups on port ${port}: in Dotpath, ws://this-computer:${port}/groups (wss:// behind HTTPS)`);
      console.log(`groups and accounts kept in ${argv.folder}`);
      if (!argv.mailCommand) console.log('no --mail-command: the codes people need to verify their email are written here, for you to pass on');
    } catch (error) {
      console.error(error.code === 'EADDRINUSE' ? `port ${argv.port} is taken: try --port` : error.message);
      process.exit(1);
    }
    const stop = () => server.stop().then(() => process.exit(0));
    process.on('SIGINT', stop);
    process.on('SIGTERM', stop);
  })
  .demandCommand(1, 'Say what to do: serve')
  .strict()
  .help()
  .parse();
