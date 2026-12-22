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
  // VBScript: [if (condition) {then}]
  // Arcade:   if (condition) {\n return then}
  const ifMatch = matchIfExpression(expression);
  if (ifMatch) {
    const booleanFunction = processGeostylerBooleanFunction(
      ifMatch.condition,
      toLowerCase,
    );
    if (booleanFunction) {
      const processedThen = templateToFProperty(
        convertExpression(ifMatch.thenPart, engine, toLowerCase), toLowerCase,
      );
      const processedElse = ifMatch.elsePart
        ? templateToFProperty(
            convertExpression(ifMatch.elsePart, engine, toLowerCase), toLowerCase,
          )
        : "";
      return {
        name: "if_then_else",
        args: [booleanFunction, processedThen, processedElse],
      } as unknown as GeoStylerStringFunction;
    }
    return processPropertyName(expression);
  }

  // Match expressions like "Round($feature.CONTOUR, 0)"
  if (/round\s*\(.*\)/i.test(expression)) {
    return processRoundExpression(expression, toLowerCase, "");
  }

  if (expression.includes("+") || expression.includes("&")) {
    const tokens = expression.includes("+")
      ? expression.split("+")
      : expression.split("&");
    const parsedExpression = tokens.map((token) => {
      token = token.trimStart().trimEnd();
      if (token.includes("[")) {
        return processPropertyName(token);
      } else {
        const literal = token.replaceAll('"', "");
        return replaceNewLineExpression(literal, engine);
      }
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
  if (clause.includes(">=")) {
    const tokens = clause.split(">=").map((t) => t.trim());
    return getSimpleFilter(">=", tokens[0], tokens[1], toLowerCase);
  }
  if (clause.includes("<=")) {
    const tokens = clause.split("<=").map((t) => t.trim());
    return getSimpleFilter("<=", tokens[0], tokens[1], toLowerCase);
  }
  if (clause.includes(">")) {
    const tokens = clause.split(">").map((t) => t.trim());
    return getSimpleFilter(">", tokens[0], tokens[1], toLowerCase);
  }
  if (clause.includes("<")) {
    const tokens = clause.split("<").map((t) => t.trim());
    return getSimpleFilter("<", tokens[0], tokens[1], toLowerCase);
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

    if (whereClause[0] === ">=") {
      return {
        name: "greaterThanOrEqualTo",
        args: [fProperty, value],
      };
    }

    if (whereClause[0] === "<=") {
      return {
        name: "lessThanOrEqualTo",
        args: [fProperty, value],
      };
    }
  }
  return null;
};

const templateToFProperty = (
  expr: string | GeoStylerStringFunction,
  toLowerCase: boolean,
): string | GeoStylerStringFunction | Fproperty => {
  if (typeof expr === "string") {
    const match = expr.match(/^{{(.+)}}$/);
    if (match) {
      return fieldToFProperty(match[1], toLowerCase);
    }
  }
  return expr;
};

interface IfMatch {
  condition: string;
  thenPart: string;
  elsePart: string;
}

const matchIfExpression = (expression: string): IfMatch | null => {
  // VBScript style: [if (condition) {then}]
  const vbMatch = expression.match(
    /\[\s*if\s*\(([^)]+)\)\s*{([^}]*)}\s*\]/is,
  );
  if (vbMatch) {
    return {
      condition: vbMatch[1],
      thenPart: vbMatch[2],
      elsePart: vbMatch.length === 4 ? convertArcadeExpression(vbMatch[3]) : "",
    };
  }
  // Arcade style: if (condition) { return then } else { return else }
  const arcadeMatch = expression.match(
    /^\s*if\s*\((.+?)\)\s*\{([\s\S]*?)\}\s*(?:else\s*\{([\s\S]*)\}\s*)?$/i,
  );
  if (arcadeMatch) {
    const stripReturn = (s: string) =>
      s.replace(/^\s*return\s+/i, "")
        .trim()
        .replace(/^"(.*)"$/, "$1")
        .replace(/^'(.*)'$/, "$1");
    return {
      condition: arcadeMatch[1],
      thenPart: stripReturn(arcadeMatch[2]),
      elsePart: arcadeMatch[3] ? stripReturn(arcadeMatch[3]) : "",
    };
  }

  return null;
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
