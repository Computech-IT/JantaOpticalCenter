const { cleanupReqFiles } = require("./upload");

function validate(schema, source = "body") {
  return (req, res, next) => {
    const result = schema.safeParse(req[source]);
    if (!result.success) {
      cleanupReqFiles(req);
      const details = result.error.issues.map((issue) => ({
        field: issue.path.join("."),
        message: issue.message,
      }));
      return res.status(400).json({
        error: details[0]?.message || "Validation failed",
        details,
      });
    }
    req[source] = result.data;
    next();
  };
}

module.exports = { validate };
