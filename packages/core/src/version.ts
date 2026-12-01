/**
 * 应用版本的唯一来源。
 *
 * CLI `--version`、`/health`、`/api/status`、打包 manifest 都读这里，
 * 避免出现「同一进程里两个地方报不同版本」的问题。
 */
export const APP_VERSION = '0.3.0';
