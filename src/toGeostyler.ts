import {
  AnchorType,
  Filter,
  GeoStylerNumberFunction,
  GeoStylerFunction,
  Rule,
  Style,
  Symbolizer,
} from "geostyler-style";
import {
  andFilter,
  convertExpression,
  convertWhereClause,
  equalFilter,
  fieldToFProperty,
  orFilter,
  processRotationExpression,
} from "./expressions.ts";
import { Options } from "./types.ts";
import {
  extractFillColor,
  extractFontWeight,
  ptToPxProp,
  WARNINGS,
} from "./toGeostylerUtils.ts";
import { processSymbolReference } from "./processSymbolReference.ts";
import {
  CIMFeatureLayer,
  CIMLabelClass,
  CIMLayerDefinition,
  CIMLayerDocument,
  CIMRasterLayer,
  CIMRenderer,
  CIMUniqueValueRenderer,
  Group,
  LabelExpressionEngine,
  LabelFeatureType,
} from "./esri/types/index.ts";
import { CIMTextSymbol } from "./esri/types/symbols/index.ts";
import { CIMBreaksRenderer } from "./esri/types/renderers/CIMBreaksRenderer.ts";
import { CIMSimpleRenderer } from "./esri/types/renderers/CIMSimpleRenderer.ts";
import { CIMMaplexRotationProperties } from "./esri/types/labeling/CIMMaplexRotationProperties.ts";
import {
  HorizontalAlignment,
} from "./esri/types/symbols/CIMTextSymbol.ts";

const alignmentToAnchor = (
  horizontal?: HorizontalAlignment,
): AnchorType => {
  if (horizontal === "Center") return "center";
  if (horizontal === "Right") return "right";
  return "left";
};

const usedIcons: string[] = [];

export const convert = async (
  layerDocument: CIMLayerDocument,
  options: Options = {},
): Promise<[Style, string[], string[]]> => {
  const geoStyler = await processLayer(
    layerDocument?.layerDefinitions?.[0],
    options,
  );
  return [geoStyler, usedIcons, WARNINGS];
};

const processLayer = async (
  layer: CIMLayerDefinition,
  options: Options,
): Promise<Style> => {
  const style: Style = {
    name: layer.name,
    rules: [],
  };

  options = {
    ...{ toLowerCase: true, replaceesri: false },
    ...options,
  };

  if (layer.type === "CIMFeatureLayer") {
    style.rules = await processFeatureLayer(layer as CIMFeatureLayer, options);
  } else if (layer.type === "CIMRasterLayer") {
    style.rules = processRasterLayer(layer as CIMRasterLayer);
  }

  return style;
};

const processFeatureLayer = async (
  layer: CIMFeatureLayer,
  options: Options = {},
): Promise<Rule[]> => {
  const toLowerCase = !!options.toLowerCase;
  const renderer = layer.renderer;
  if (!renderer) {
    WARNINGS.push(`No renderer on layer: ${layer.name}`);
    return [];
  }
  const rules = await processRenderer(renderer, options);

  if (layer.labelVisibility) {
    for (const labelClass of layer.labelClasses || []) {
      rules.push(processLabelClass(labelClass, toLowerCase));
    }
  }

  const rotation = getSymbolRotationFromVisualVariables(renderer, toLowerCase);
  if (rotation) {
    rules.forEach((rule) => {
      assignRotation(rotation, rule.symbolizers);
    });
  }
  return rules;
};

const processRenderer = async (
  renderer: CIMRenderer,
  options: Options,
): Promise<Rule[]> => {
  const rules: Rule[] = [];
  // CIMSimpleRenderer
  if (renderer.type === "CIMSimpleRenderer") {
    rules.push(
      await processSimpleRenderer(renderer as CIMSimpleRenderer, options),
    );
    return rules;
  }
  // CIMUniqueValueRenderer
  if (renderer.type === "CIMUniqueValueRenderer") {
    const uvRenderer = renderer as CIMUniqueValueRenderer;
    if (uvRenderer.groups) {
      for await (const group of uvRenderer.groups) {
        rules.push(
          ...(await processUniqueValueGroup(
            uvRenderer.fields!,
            group,
            options,
          )),
        );
      }
    } else if (uvRenderer.defaultSymbol) {
      // This is really a simple renderer
      const rule: Rule = {
        name: "",
        symbolizers: await processSymbolReference(
          uvRenderer.defaultSymbol,
          options,
        ),
      };
      rules.push(rule);
    }
    return rules;
  }
  // CIMClassBreaksRenderer
  if (renderer.type === "CIMClassBreaksRenderer") {
    const breaksRenderer = renderer as CIMBreaksRenderer;
    if (
      ["GraduatedColor", "GraduatedSymbol"].includes(
        breaksRenderer.classBreakType,
      )
    ) {
      rules.push(
        ...(await processClassBreaksRenderer(breaksRenderer, options)),
      );
      return rules;
    }
  }
  WARNINGS.push(`Unsupported renderer type: ${renderer}`);
  return rules;
};

const processRasterLayer = (_layer: CIMRasterLayer): [] => {
  WARNINGS.push("CIMRasterLayer are not supported yet.");
  // const rules = [{ name: layer.name, symbolizers: [rasterSymbolizer(layer)] }];
  // geostyler.rules = rules;
  return [];
};

const assignRotation = (
  rotation: GeoStylerNumberFunction,
  symbolizers: Symbolizer[],
) => {
  symbolizers
    .filter(
      (symbolizer) =>
        symbolizer.kind === "Text" ||
        symbolizer.kind === "Icon" ||
        symbolizer.kind === "Mark",
    )
    .forEach((symbolizer) => {
      symbolizer.rotate = rotation;
    });
};

const processClassBreaksRenderer = async (
  renderer: CIMBreaksRenderer,
  options: Options = {},
): Promise<Rule[]> => {
  const rules: Rule[] = [];
  const symbolsAscending: Symbolizer[][] = [];
  const field = renderer.field;
  let lastbound: number | null = null;
  const toLowerCase = !!options.toLowerCase;
  const rotation = getSymbolRotationFromVisualVariables(renderer, toLowerCase);

  const rendererBreaks = renderer.breaks || [];
  for await (const rBreak of rendererBreaks) {
    const symbolizers = await processSymbolReference(rBreak.symbol, options);
    const upperbound = rBreak.upperBound || 0;

    let filter: Filter;
    if (lastbound !== null) {
      filter = [
        "&&",
        [">", toLowerCase ? field.toLowerCase() : field, lastbound],
        ["<=", toLowerCase ? field.toLowerCase() : field, upperbound],
      ];
    } else {
      filter = ["<=", toLowerCase ? field.toLowerCase() : field, upperbound];
    }
    lastbound = upperbound;

    if (rotation) {
      assignRotation(rotation, symbolizers);
    }

    const ruleDef: Rule = {
      filter,
      symbolizers,
      name: rBreak.label || "classbreak",
    };

    symbolsAscending.push(symbolizers);
    rules.push(ruleDef);
  }

  if (!renderer.showInAscendingOrder) {
    rules.reverse();
    for (const [index, rule] of rules.entries()) {
      rule.symbolizers = symbolsAscending[index];
    }
  }

  return rules;
};

const processLabelClass = (
  labelClass: CIMLabelClass,
  toLowerCase: boolean,
): Rule => {
  // TODO ConvertTextSymbol:
  if (labelClass.textSymbol?.symbol?.type !== "CIMTextSymbol") {
    return { name: "", symbolizers: [] };
  }

  const textSymbol = labelClass.textSymbol?.symbol as CIMTextSymbol;
  const expression: string | GeoStylerFunction = convertExpression(
    labelClass?.expression ?? "",
    labelClass.expressionEngine ?? LabelExpressionEngine.Arcade,
    toLowerCase,
  );
  const fontFamily = textSymbol?.fontFamilyName || "Arial";
  const fontSize = ptToPxProp(textSymbol, "height", 12, true);

  const color = extractFillColor(textSymbol?.symbol?.symbolLayers ?? []);
  const fontWeight = extractFontWeight(textSymbol);
  const rotationProps =
    labelClass.maplexLabelPlacementProperties?.rotationProperties ||
    ({} as CIMMaplexRotationProperties);
  const rotationField = rotationProps.rotationField;

  const symbolizer: Symbolizer = {
    kind: "Text",
    anchor: alignmentToAnchor(textSymbol.horizontalAlignment),
    rotate: 0.0,
    color: color,
    font: [fontFamily],
    label: expression,
    size: fontSize,
    fontWeight: fontWeight,
  };

  const maxCharInLabel =
    labelClass.maplexLabelPlacementProperties?.labelStackingProperties
      ?.maximumNumberOfCharsPerLine;
  if (maxCharInLabel) {
    // Approximate pixel width: average character is ~0.5 * font height.
    symbolizer.wrap = Math.round(maxCharInLabel * fontSize * 0.5);
  }
  const stdProperties = labelClass.standardLabelPlacementProperties;
  const stdPlacementType = stdProperties?.featureType;
  const stdPointPlacementType = stdProperties?.pointPlacementMethod;
  const maplexProperties = labelClass.maplexLabelPlacementProperties;
  const maplexPlacementType = maplexProperties?.featureType;
  const maplexPrimaryOffset = ptToPxProp(
    maplexProperties ?? {},
    "primaryOffset",
    0,
  );
  const maplexPointPlacementMethod = maplexProperties?.pointPlacementMethod;

  if (
    stdPlacementType === LabelFeatureType.Line &&
    maplexPlacementType === LabelFeatureType.Line
  ) {
    symbolizer.placement = "line";
    const primaryOffset =
      maplexPrimaryOffset ?? ptToPxProp(textSymbol, "primaryOffset", 0);
    symbolizer.perpendicularOffset =
      primaryOffset !== 0 ? primaryOffset + fontSize / 2 : 0;
  } else if (
    maplexPlacementType === LabelFeatureType.Point &&
    maplexPointPlacementMethod === "AroundPoint"
  ) {
    const offset = maplexPrimaryOffset + fontSize / 2;
    symbolizer.offset = [offset, offset * -1];
  } else if (
    stdPlacementType === LabelFeatureType.Point &&
    stdPointPlacementType === "AroundPoint"
  ) {
    const offset = maplexPrimaryOffset + fontSize / 2;
    symbolizer.offset = [offset, offset * -1];
  } else {
    symbolizer.offset = [0, 0];
  }

  if (rotationField) {
    const fProperty = fieldToFProperty(rotationField, toLowerCase);
    symbolizer.rotate = { args: [fProperty, -1], name: "mul" };
  } else {
    symbolizer.rotate = 0;
  }

  const haloSize = ptToPxProp(textSymbol, "haloSize", 0);
  if (haloSize && textSymbol.haloSymbol) {
    const haloColor = extractFillColor(
      textSymbol?.haloSymbol?.symbolLayers ?? [],
    );
    Object.assign(symbolizer, {
      haloColor: haloColor,
      haloWidth: haloSize,
      haloOpacity: 1,
    });
  }

  // @ts-ignore FIXME see issue #67
  // Grouping labels if thinDuplicateLabels is true, or in case of polygons, if numLabelsOption is OneLabelPerName
  symbolizer.group =
    labelClass.maplexLabelPlacementProperties?.thinDuplicateLabels ||
    (maplexPlacementType === LabelFeatureType.Polygon &&
      labelClass.standardLabelPlacementProperties?.numLabelsOption ===
        "OneLabelPerName");

  const rule: Rule = { name: "", symbolizers: [symbolizer] };

  const scaleDenominator = processScaleDenominator(
    labelClass.minimumScale,
    labelClass.maximumScale,
  );
  if (scaleDenominator) {
    rule.scaleDenominator = scaleDenominator;
  }

  if (labelClass.whereClause) {
    rule.filter = convertWhereClause(labelClass.whereClause, toLowerCase);
  }

  return rule;
};

const processSimpleRenderer = async (
  renderer: CIMSimpleRenderer,
  options: Options,
): Promise<Rule> => {
  return {
    name: renderer.label || "",
    symbolizers: await processSymbolReference(renderer.symbol, options),
  };
};

const processUniqueValueGroup = async (
  fields: string[],
  group: Group,
  options: Options,
): Promise<Rule[]> => {
  const toLowerCase = options.toLowerCase || false;
  const rules: Rule[] = [];
  group.classes = group.classes || [];
  for await (const oneClass of group.classes) {
    const name = oneClass.label || "label";
    const values = oneClass.values;
    const conditions: Filter[] = [];

    values
      .filter((value) => "fieldValues" in value)
      .forEach((value) => {
        const fieldValues = value.fieldValues;
        let condition = equalFilter(fields[0], fieldValues[0], toLowerCase);
        for (const [fieldValue, fieldName] of fieldValues
          .slice(1)
          .map((fv: unknown, idx: number) => [fv, fields[idx + 1]])) {
          condition = andFilter([
            condition,
            equalFilter(`${fieldName}`, `${fieldValue}`, toLowerCase),
          ]);
        }
        conditions.push(condition);
      });

    let ruleFilter: Filter | null = null;
    if (conditions.length) {
      ruleFilter =
        conditions.length === 1 ? conditions[0] : orFilter(conditions);
      const rule: Rule = {
        name,
        filter: ruleFilter,
        symbolizers: await processSymbolReference(oneClass.symbol, options),
      };
      const scaleDenominator = processScaleDenominator(
        oneClass.symbol.minScale,
        oneClass.symbol.maxScale,
      );
      if (scaleDenominator) {
        rule.scaleDenominator = scaleDenominator;
      }
      rules.push(rule);
    }
    const alternateSymbols = oneClass.alternateSymbols || [];
    for await (const symbolRef of alternateSymbols) {
      const altRule: Rule = {
        name,
        symbolizers: await processSymbolReference(symbolRef, options),
      };
      if (ruleFilter) {
        altRule.filter = ruleFilter;
      }
      const scaleDenominator = processScaleDenominator(
        symbolRef.minScale,
        symbolRef.maxScale,
      );
      if (scaleDenominator) {
        altRule.scaleDenominator = scaleDenominator;
      }
      rules.push(altRule);
    }
  }

  return rules;
};

const getSymbolRotationFromVisualVariables = (
  renderer: CIMRenderer | null,
  toLowerCase: boolean,
): GeoStylerNumberFunction | null => {
  const visualVariables = renderer?.visualVariables ?? [];
  visualVariables.find((visualVariable) => {
    if (visualVariable.type !== "CIMRotationVisualVariable") {
      return false;
    }
    const expression =
      visualVariable.visualVariableInfoZ?.valueExpressionInfo?.expression ||
      visualVariable.visualVariableInfoZ?.expression;
    const rotationType = visualVariable.rotationTypeZ;
    if (!expression) {
      return null;
    }
    return processRotationExpression(expression, rotationType, toLowerCase);
  });
  return null;
};

const processScaleDenominator = (
  minimumScale?: number,
  maximumScale?: number,
): { [key: string]: number } | null => {
  if (minimumScale === undefined && maximumScale === undefined) {
    return null;
  }
  const scaleDenominator: { [key: string]: number } = {};
  if (minimumScale !== undefined && !isNaN(minimumScale)) {
    scaleDenominator.max = minimumScale;
  }
  if (maximumScale !== undefined && !isNaN(maximumScale)) {
    scaleDenominator.min = maximumScale;
  }
  if (Object.keys(scaleDenominator).length === 0) {
    return null;
  }
  return scaleDenominator;
};
