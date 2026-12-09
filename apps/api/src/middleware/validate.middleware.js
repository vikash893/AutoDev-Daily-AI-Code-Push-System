export function validate(schema, source = "body") {
  return (request, _response, next) => {
    const result = schema.safeParse(request[source]);
    if (!result.success) {
      next(Object.assign(new Error("Request validation failed"), {
        status: 400,
        details: result.error.issues.map(({ path, message }) => ({ path: path.join("."), message })),
      }));
      return;
    }
    request.validated = result.data;
    next();
  };
}
