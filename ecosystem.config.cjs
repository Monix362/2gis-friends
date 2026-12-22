module.exports = {
  apps: [
    {
      name: '2gis-watch',
      script: 'dist/cli.js',
      args: 'watch',
      cwd: __dirname,
      autorestart: true,
      restart_delay: 10_000,
      max_restarts: 50,
      // Lets an in-flight hide/show request finish before the process is killed.
      kill_timeout: 30_000,
      out_file: 'logs/watch.log',
      error_file: 'logs/watch.err.log',
      merge_logs: true,
      time: true,
    },
  ],
};
