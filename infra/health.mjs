import http from "node:http";
const req = http.get(
  {
    hostname: "127.0.0.1",
    port: process.env.PORT || 3276,
    path: "/health/ready",
    headers: {
      host: process.env.EDY_ORIGIN
        ? new URL(process.env.EDY_ORIGIN).host
        : "127.0.0.1",
    },
  },
  (res) => {
    res.resume();
    process.exitCode = res.statusCode === 200 ? 0 : 1;
  },
);
req.setTimeout(4500, () => req.destroy());
req.on("error", () => {
  process.exitCode = 1;
});
