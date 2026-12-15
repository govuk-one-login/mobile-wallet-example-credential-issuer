import { createKmsSigner } from "../signing";
import { createHandler } from "./handler";

export const handler = createHandler({
  now: () => new Date(),
  createSigner: createKmsSigner,
});
