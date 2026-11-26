// `node:os` in the browser bundle: the few values the generator's path discovery asks for (none matter: the browser passes
// every directory explicitly).
const os = { homedir: () => "/home/user", tmpdir: () => "/tmp", platform: () => "browser", EOL: "\n" };
export default os;
export const { homedir, tmpdir, platform, EOL } = os;
