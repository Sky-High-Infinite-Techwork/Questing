// Says when each request came and ended inside the server, and when its one thread was held up.
const http = require("node:http");
const say = (words) => process.stdout.write(`EXP server ${new Date().toISOString()} ${words}\n`);
const emit = http.Server.prototype.emit;
http.Server.prototype.emit = function (name, ...rest) {
  if (name === "request") {
    const [ask, reply] = rest;
    const began = Date.now();
    say(`came ${ask.method} ${ask.url}`);
    reply.on("close", () => say(`ended ${ask.url} ${reply.statusCode} whole=${reply.writableFinished} ${Date.now() - began} ms`));
  }
  return emit.call(this, name, ...rest);
};
let last = Date.now();
setInterval(() => {
  const now = Date.now();
  if (now - last > 600) say(`held up ${now - last - 100} ms`);
  last = now;
}, 100).unref();
