import { describe, expect, it, beforeAll } from "vitest";
import { ReadStyleResult, TextSymbolizer } from "geostyler-style";
import { loadGeostylerStyle } from "./testUtils.ts";
import { convertExpression } from "../src/expressions.ts";
import { LabelExpressionEngine } from "../src/esri/types/index.ts";

describe("Parse lyrx with sql expression", () => {
  let geostylerStyle: ReadStyleResult;

  beforeAll(async () => {
    geostylerStyle = await loadGeostylerStyle(
      "./tests/testdata/labeling/layer_with_sql_expression.lyrx",
    );
  });

  it("should parse label class expression", () => {
    const rules = geostylerStyle.output!.rules;
    expect(rules.length).toEqual(2);
    expect(rules[1].filter).toEqual([">", "einzelnachtrag", "0"]);
  });
});

describe("Parse lyrx with vbscript label classes", () => {
  let geostylerStyle: ReadStyleResult;

  beforeAll(async () => {
    geostylerStyle = await loadGeostylerStyle(
      "./tests/testdata/labeling/layer_with_vbscript_label_classes.lyrx",
    );
  });

  it("should have parse label expression", () => {
    const rules = geostylerStyle.output!.rules;
    expect(rules.length).toEqual(2);
    const textSymbolizer = rules[1].symbolizers[0] as TextSymbolizer;
    expect(textSymbolizer.kind).toEqual("Text");
    expect(textSymbolizer.label).toEqual({
      name: "strConcat",
      args: ["{{bew_nr}}", " / ", "{{bew_foerde}}", " l/s"],
    });
  });
});

describe("Parse layer with CIMSolidFill label symbol", () => {
  let geostylerStyle: ReadStyleResult;

  beforeAll(async () => {
    geostylerStyle = await loadGeostylerStyle(
      "./tests/testdata/labeling/label_with_CIMSolidFill_text_symbol.lyrx",
    );
  });

  it("should have parse label expression", () => {
    const rules = geostylerStyle.output!.rules;
    expect(rules.length).toEqual(2);
    const textSymbolizer = rules[1].symbolizers[0] as TextSymbolizer;
    expect(textSymbolizer.kind).toEqual("Text");
    expect(textSymbolizer.anchor).toEqual("left");
    expect(textSymbolizer.rotate).toEqual(0);
    expect(textSymbolizer.font).contain("Tahoma");
    expect(textSymbolizer.label).toEqual("{{name}}");
    expect(textSymbolizer.color).toEqual("#38a800");
    expect(textSymbolizer.fontWeight).toEqual("normal");
    expect(textSymbolizer.wrap).toEqual(288);
  });
});

describe("Parse layer with halo label symbol", () => {
  let geostylerStyle: ReadStyleResult;

  beforeAll(async () => {
    geostylerStyle = await loadGeostylerStyle(
      "./tests/testdata/labeling/label_with_halo_text_symbol.lyrx",
    );
  });

  it("should have parse label expression", () => {
    const rules = geostylerStyle.output!.rules;
    expect(rules.length).toEqual(2);
    const textSymbolizer = rules[1].symbolizers[0] as TextSymbolizer;
    expect(textSymbolizer.kind).toEqual("Text");
    expect(textSymbolizer.anchor).toEqual("left");
    expect(textSymbolizer.rotate).toEqual(0);
    expect(textSymbolizer.font).contain("Tahoma");
    expect(textSymbolizer.label).toEqual("{{name}}");
    expect(textSymbolizer.color).toEqual("#38a800");
    expect(textSymbolizer.fontWeight).toEqual("normal");
    expect(textSymbolizer.haloColor).toEqual("#ffffff");
    expect(textSymbolizer.offset).toEqual([16, -16]);
    expect(textSymbolizer.haloWidth).toEqual(4.0);
  });
});

describe("Parse layer with PerpendicularOffset label symbol", () => {
  let geostylerStyle: ReadStyleResult;

  beforeAll(async () => {
    geostylerStyle = await loadGeostylerStyle(
      "./tests/testdata/labeling/label_with_PerpendicularOffset.lyrx",
    );
  });

  it("should have parse label expression", () => {
    const rules = geostylerStyle.output!.rules;
    expect(rules.length).toEqual(3);
    const textSymbolizer = rules[2].symbolizers[0] as TextSymbolizer;
    expect(textSymbolizer.kind).toEqual("Text");
    expect(textSymbolizer.font).contain("Arial");
    expect(textSymbolizer.label).toEqual("{{hoehe}}");
    expect(textSymbolizer.color).toEqual("#005ce6");
    expect(textSymbolizer.fontWeight).toEqual("bold");
    expect(textSymbolizer.haloColor).toEqual("#ffffff");
    expect(textSymbolizer.placement).toEqual("line");
    expect((textSymbolizer as any).perpendicularOffset).toEqual(10);
  });
});

describe("Parse lyrx with Arcade string functions (mid, concat, newline)", () => {
  let geostylerStyle: ReadStyleResult;

  beforeAll(async () => {
    geostylerStyle = await loadGeostylerStyle(
      "./tests/testdata/labeling/label_with_arcade_string_functions.lyrx",
    );
  });

  it("should parse mid() as strSubstring in concatenated expression", () => {
    const rules = geostylerStyle.output!.rules;
    expect(rules.length).toEqual(2);
    const textSymbolizer = rules[1].symbolizers[0] as TextSymbolizer;
    expect(textSymbolizer.kind).toEqual("Text");
    expect(textSymbolizer.label).toEqual({
      name: "strConcat",
      args: [
        "{{gemeinde}}",
        "\n",
        {
          name: "strSubstring",
          args: [{ name: "property", args: ["datum"] }, 0, 10],
        },
      ],
    });
  });
});

describe("Parse lyrx with rounding in label expression", () => {
  let geostylerStyle: ReadStyleResult;

  beforeAll(async () => {
    geostylerStyle = await loadGeostylerStyle(
      "./tests/testdata/labeling/label_with_rounding.lyrx",
    );
  });

  const expectedLabel = {
    name: "numberFormat",
    args: ["#", { name: "property", args: ["contour"] }, ""],
  };

  it("should parse label class expression", () => {
    const rules = geostylerStyle.output!.rules;
    expect(rules.length).toEqual(2);
    const textSymbolizer = rules[1].symbolizers[0] as TextSymbolizer;
    expect(textSymbolizer.kind).toEqual("Text");
    expect(textSymbolizer.label).toEqual(expectedLabel);
  });
});

describe("Arcade string function conversion", () => {
  const arcade = LabelExpressionEngine.Arcade;

  it("should convert mid() to strSubstring", () => {
    const result = convertExpression(
      "mid($feature.Datum, 0, 10)",
      arcade,
      true,
    );
    expect(result).toEqual({
      name: "strSubstring",
      args: [{ name: "property", args: ["datum"] }, 0, 10],
    });
  });

  it("should convert mid() with non-zero start", () => {
    const result = convertExpression(
      "mid($feature.Name, 3, 5)",
      arcade,
      true,
    );
    expect(result).toEqual({
      name: "strSubstring",
      args: [{ name: "property", args: ["name"] }, 3, 8],
    });
  });

  it("should convert left() to strSubstring", () => {
    const result = convertExpression(
      "left($feature.Code, 4)",
      arcade,
      true,
    );
    expect(result).toEqual({
      name: "strSubstring",
      args: [{ name: "property", args: ["code"] }, 0, 4],
    });
  });

  it("should convert upper() to strToUpperCase", () => {
    const result = convertExpression(
      "upper($feature.Name)",
      arcade,
      true,
    );
    expect(result).toEqual({
      name: "strToUpperCase",
      args: [{ name: "property", args: ["name"] }],
    });
  });

  it("should convert lower() to strToLowerCase", () => {
    const result = convertExpression(
      "lower($feature.Name)",
      arcade,
      true,
    );
    expect(result).toEqual({
      name: "strToLowerCase",
      args: [{ name: "property", args: ["name"] }],
    });
  });

  it("should convert trim() to strTrim", () => {
    const result = convertExpression(
      "trim($feature.Label)",
      arcade,
      true,
    );
    expect(result).toEqual({
      name: "strTrim",
      args: [{ name: "property", args: ["label"] }],
    });
  });

  it("should convert replace() to strReplace", () => {
    const result = convertExpression(
      "replace($feature.Text, '-', '/')",
      arcade,
      true,
    );
    expect(result).toEqual({
      name: "strReplace",
      args: [{ name: "property", args: ["text"] }, "-", "/", true],
    });
  });

  it("should handle mid() inside concatenation", () => {
    const result = convertExpression(
      "$feature.Gemeinde + TextFormatting.NewLine + mid($feature.Datum, 0, 10)",
      arcade,
      true,
    );
    expect(result).toEqual({
      name: "strConcat",
      args: [
        "{{gemeinde}}",
        "\n",
        {
          name: "strSubstring",
          args: [{ name: "property", args: ["datum"] }, 0, 10],
        },
      ],
    });
  });
});
