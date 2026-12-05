import * as schema from "./schema";
import * as relations from "./relations";

export const fullSchema = { ...schema, ...relations };
