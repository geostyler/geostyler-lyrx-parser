import { LabelExpressionEngine } from "./esri/types/index.ts";
import {
  CombinationFilter,
  ComparisonOperator,
  Filter,
  Fproperty,
  GeoStylerNumberFunction,
  GeoStylerStringFunction,
  GeoStylerFunction,
} from "geostyler-style";
import { WARNINGS } from "./toGeostylerUtils.ts";

export const fieldToFProperty = (
  field: string,
  toLowerCase: boolean,
): Fproperty => {
  return {
    args: [toLowerCase ? field.toLowerCase() : field],
    name: "property",
  };
};

export const andFilter = (filters: Filter[]): CombinationFilter => {
  return ["&&", ...filters];
};

export const orFilter = (conditions: Filter[]): CombinationFilter => {
  return ["||", ...conditions];
};

export const equalFilter = (
  name: string,
  val: string,
  toLowerCase: boolean,
): Filter => {
  return getSimpleFilter("==", name, val, toLowerCase);
};

export const getSimpleFilter = (
  operator: ComparisonOperator,
  value1: string,
  value2: string,
  toLowerCase = true,
): Filter => {
  return [
    operator,
    stringToParameter(value1, toLowerCase),
    stringToParameter(value2, false),
  ];
};

export const convertExpression = (
  rawExpression: string,
  engine: LabelExpressionEngine,
  toLowerCase: boolean,
): string | GeoStylerStringFunction => {
  let expression: string = rawExpression;
  if (engine === LabelExpressionEngine.Arcade) {
    expression = convertArcadeExpression(rawExpression);
  }
  if (toLowerCase) {
    expression = expression.toLowerCase();
  }

  // Handle if-then-else expressions.
  const regex = /\[\s*if\s*\(([^)]+)\)\s*{([^}]*)}\s*\]/is;
  const match = expression.match(regex);
  if (match) {
    const condition = match[1];
    const thenPart = match[2];
    const elsePart =
      match.length === 4 ? convertArcadeExpression(match[3]) : "";

    const booleanFunction = processGeostylerBooleanFunction(
      condition,
      toLowerCase,
    );
    if (booleanFunction) {
      const processedThen = convertExpression(thenPart, engine, toLowerCase);
      return {
        name: "if_then_else",
        args: [booleanFunction, processedThen, elsePart],
      } as unknown as GeoStylerStringFunction;
    }
    return processPropertyName(expression);
  }

  // Match expressions like "Round($feature.CONTOUR, 0)"
  if (/round\s*\(.*\)/i.test(expression)) {
    return processRoundExpression(expression, toLowerCase, "");
  }

  // Check for standalone Arcade string function calls.
  const arcadeFunc = processArcadeStringFunction(expression, toLowerCase);
  if (arcadeFunc) {
    return arcadeFunc;
  }

  if (expression.includes("+") || expression.includes("&")) {
    const tokens = splitConcatenation(expression);
    const parsedExpression: (string | GeoStylerStringFunction)[] = tokens.map((token) => {
      token = token.trim();
      return processToken(token, toLowerCase, engine);
    });
    return {
      name: "strConcat",
      args: parsedExpression,
    };
  }
  return replaceNewLineExpression(processPropertyName(expression), engine);
};

export const convertWhereClause = (
  clause: string,
  toLowerCase: boolean,
): Filter => {
  clause = clause.replace("(", "").replace(")", "");
  if (clause.includes(" AND ")) {
    const subexpressions = clause.split(" AND ").map((s) => s.trim());
    return andFilter(
      subexpressions.map((s) => convertWhereClause(s, toLowerCase)),
    );
  }
  if (clause.includes("=")) {
    const tokens = clause.split("=").map((t) => t.trim());
    return getSimpleFilter("==", tokens[0], tokens[1], toLowerCase);
  }
  if (clause.includes("<>")) {
    const tokens = clause.split("<>").map((t) => t.trim());
    return getSimpleFilter("!=", tokens[0], tokens[1], toLowerCase);
  }
  if (clause.includes(">")) {
    const tokens = clause.split(">").map((t) => t.trim());
    return getSimpleFilter(">", tokens[0], tokens[1], toLowerCase);
  }
  if (clause.toLowerCase().includes(" in ")) {
    clause = clause.replace(" IN ", " in ");
    const tokens = clause.split(" in ");
    const attribute = tokens[0];
    let values: string[] = [];
    if (tokens[1].startsWith("() ")) {
      values = tokens[1].substring(3).split(",");
    }
    const subexpressions: Filter[] = [];
    values.forEach((value) => {
      subexpressions.push(
        getSimpleFilter(
          "==",
          `${stringToParameter(attribute, toLowerCase)}`,
          `${stringToParameter(value, toLowerCase)}`,
        ),
      );
    });
    if (values.length === 1) {
      return subexpressions[0];
    }
    let accum: Filter = orFilter([subexpressions[0], subexpressions[1]]);
    for (let subexpression of subexpressions.slice(2)) {
      accum = orFilter([accum, subexpression]);
    }
    return accum;
  }
  WARNINGS.push(
    `Clause skipped because it is not supported as filter: ${clause}}`,
  );
  return ["==", 0, 0];
};

export const processRotationExpression = (
  expression: string,
  rotationType: string,
  toLowerCase: boolean,
): GeoStylerNumberFunction | null => {
  const field = expression.includes("$feature")
    ? convertArcadeExpression(expression)
    : processPropertyName(expression);
  const fProperty: Fproperty = fieldToFProperty(field, toLowerCase);
  if (rotationType === "Arithmetic") {
    return { args: [fProperty, -1], name: "mul" };
  } else if (rotationType === "Geographic") {
    return { args: [fProperty, 90], name: "sub" };
  }
  return null;
};

export const processRoundExpression = (
  expression: string,
  toLowerCase: boolean,
  language: string,
): GeoStylerStringFunction | string => {
  // Match expressions like "Round([CONTOUR], 0)" or "round({{CONTOUR}}, 0)" and processes the field and decimal places
  const match = expression.match(
    /round\s*\(\s*(?:\[(\w+)\]|{{(\w+)}})\s*,\s*(\d+)\s*\)/i,
  );
  if (match) {
    const field = match[1] || match[2]; // Get field from either bracket type
    const decimalPlaces = Number(match[3]);
    const fProperty: Fproperty = fieldToFProperty(field, toLowerCase);
    let decimalFormat: string;
    if (decimalPlaces === 0) {
      decimalFormat = "#";
    } else {
      decimalFormat = "#." + "#".repeat(decimalPlaces);
    }
    return {
      args: [decimalFormat, fProperty, language],
      name: "numberFormat",
    };
  }
  return expression;
};

export const processGeostylerBooleanFunction = (
  expression: string,
  toLowerCase: boolean,
): GeoStylerFunction | null => {
  const whereClause = convertWhereClause(expression, toLowerCase);
  if (Array.isArray(whereClause) && whereClause.length === 3) {
    // Extract field name and remove brackets if present
    let fieldName = String(whereClause[1]);
    // Remove [ ] or {{ }} brackets from property names
    fieldName = fieldName
      .replace(/^\[(.+)\]$/, "$1")
      .replace(/^{{(.+)}}$/, "$1");

    const fProperty: Fproperty = fieldToFProperty(fieldName, toLowerCase);
    const value = Number(whereClause[2]);
    if (whereClause[0] === ">") {
      return {
        name: "greaterThan",
        args: [fProperty, value],
      };
    }

    if (whereClause[0] === "==") {
      return {
        name: "equalTo",
        args: [fProperty, value],
      };
    }

    if (whereClause[0] === "<") {
      return {
        name: "lessThan",
        args: [fProperty, value],
      };
    }

    if (whereClause[0] === "!=") {
      return {
        name: "notEqualTo",
        args: [fProperty, value],
      };
    }
  }
  return null;
};

const splitConcatenation = (expression: string): string[] => {
  const separator = expression.includes("+") ? "+" : "&";
  return splitNested(expression, separator);
};

const processToken = (
  token: string,
  toLowerCase: boolean,
  engine: LabelExpressionEngine,
): string | GeoStylerStringFunction => {
  const arcadeFunc = processArcadeStringFunction(token, toLowerCase);
  if (arcadeFunc) {
    return arcadeFunc;
  }
  if (token.includes("[")) {
    return processPropertyName(token);
  }
  const literal = token.replaceAll("\"", "");
  return replaceNewLineExpression(literal, engine);
};

const processArcadeStringFunction = (
  token: string,
  toLowerCase: boolean,
): GeoStylerStringFunction | null => {
  const funcMatch = token.match(
    /^(mid|left|upper|lower|trim|replace)\s*\((.+)\)$/i,
  );
  if (!funcMatch) {
    return null;
  }
  const funcName = funcMatch[1].toLowerCase();
  const innerArgs = splitNested(funcMatch[2], ",");

  const resolveArg = (arg: string): string | Fproperty | GeoStylerStringFunction => {
    arg = arg.trim();
    const nested = processArcadeStringFunction(arg, toLowerCase);
    if (nested) {
      return nested;
    }
    if (arg.includes("[")) {
      const field = arg.replace(/^\[/, "").replace(/\]$/, "");
      return fieldToFProperty(field, toLowerCase);
    }
    return arg.replaceAll("\"", "").replaceAll("'", "");
  };

  switch (funcName) {
    case "mid": {
      if (innerArgs.length < 3) {
        return null;
      }
      const str = resolveArg(innerArgs[0]);
      const start = Number(innerArgs[1].trim());
      const length = Number(innerArgs[2].trim());
      return {
        name: "strSubstring",
        args: [str, start, start + length],
      };
    }
    case "left": {
      if (innerArgs.length < 2) {
        return null;
      }
      const str = resolveArg(innerArgs[0]);
      const length = Number(innerArgs[1].trim());
      return {
        name: "strSubstring",
        args: [str, 0, length],
      };
    }
    case "upper": {
      if (innerArgs.length < 1) {
        return null;
      }
      const str = resolveArg(innerArgs[0]);
      return { name: "strToUpperCase", args: [str] };
    }
    case "lower": {
      if (innerArgs.length < 1) {
        return null;
      }
      const str = resolveArg(innerArgs[0]);
      return { name: "strToLowerCase", args: [str] };
    }
    case "trim": {
      if (innerArgs.length < 1) {
        return null;
      }
      const str = resolveArg(innerArgs[0]);
      return { name: "strTrim", args: [str] };
    }
    case "replace": {
      if (innerArgs.length < 3) {
        return null;
      }
      const str = resolveArg(innerArgs[0]);
      const search = resolveArg(innerArgs[1]);
      const replacement = resolveArg(innerArgs[2]);
      return { name: "strReplace", args: [str, search, replacement, true] };
    }
    default:
      return null;
  }
};

const splitNested = (str: string, separator: string): string[] => {
  const parts: string[] = [];
  let current = "";
  let depth = 0;

  for (let i = 0; i < str.length; i++) {
    const ch = str[i];
    if (ch === "(") {
      depth++;
      current += ch;
    } else if (ch === ")") {
      depth--;
      current += ch;
    } else if (ch === separator && depth === 0) {
      parts.push(current);
      current = "";
    } else {
      current += ch;
    }
  }
  parts.push(current);
  return parts;
};

const replaceNewLineExpression = (
  literal: string,
  engine: LabelExpressionEngine,
): string => {
  let result = literal;
  if (engine === LabelExpressionEngine.Arcade) {
    result = result.replace(/TextFormatting\.NewLine/gi, "\n");
  } else {
    result = result.replace(/vbNewLine/gi, "\n");
  }
  // Replace spaces with non-breaking space character (U+00A0)
  result = result.replace(/ /g, "\u00A0");
  return result;
};

const processPropertyName = (token: string): string => {
  return token.replace("[", "{{").replace("]", "}}").trim();
};

const convertArcadeExpression = (expression: string): string => {
  // Replace each $feature.PropertyName with [PropertyName] separately
  // This preserves other parts of the expression like TextFormatting.NewLine, functions, etc.
  return expression.replace(/\$feature\.(\w+)/g, "[$1]");
};

const stringToParameter = (s: string, toLowerCase: boolean): string | null => {
  if (
    (s.startsWith("'") && s.endsWith("'")) ||
    (s.startsWith('"') && s.endsWith('"'))
  ) {
    // Removes quote around and returns.
    return s.substring(1).substring(0, s.length - 2);
  }
  if (s === "<Null>") {
    return null;
  }
  // Lowercase if it's wanted and (first letter) alphabetical then alphanumerical.
  if (toLowerCase && s.match(/^[A-zÀ-ú_-][[A-zÀ-ú0-9-_]*$/)) {
    s = s.toLowerCase();
  }
  // Returns as is.
  return s;
};
