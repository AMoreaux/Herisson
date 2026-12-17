import { identity } from "./service.js";

Deno.serve((request) => identity(request));
