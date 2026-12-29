import { secureResponse } from "../_shared";

export const onRequest: PagesFunction<Env> = async (context) => {
  const response = await context.next();
  return secureResponse(response);
};
