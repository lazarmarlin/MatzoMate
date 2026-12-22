import type { NextConfig } from "next";

const config: NextConfig = {
  // The list is read from disk at run time, so it has to ship with the server functions.
  outputFileTracingIncludes: { "/api/**": ["./data/ingredients.txt"] },
};

export default config;
