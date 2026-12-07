import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parse, type CollectionTag, type ScalarTag } from "yaml";
import { describe, expect, it } from "vitest";

const intrinsics = [
  ["!Ref", "Ref"],
  ["!Sub", "Fn::Sub"],
  ["!If", "Fn::If"],
  ["!Equals", "Fn::Equals"],
  ["!Not", "Fn::Not"],
  ["!FindInMap", "Fn::FindInMap"],
  ["!GetAtt", "Fn::GetAtt"],
] as const;

const scalarTags: ScalarTag[] = intrinsics.map(([tag, key]) => ({
  tag,
  resolve: (value: string) => ({ [key]: value }),
}));
const sequenceTags: CollectionTag[] = intrinsics.map(([tag, key]) => ({
  tag,
  collection: "seq",
  resolve: (seq) => ({ [key]: seq.toJSON() as unknown }),
}));

const template = parse(
  readFileSync(resolve(import.meta.dirname, "../../template.yaml"), "utf8"),
  { customTags: [...scalarTags, ...sequenceTags] },
) as unknown;

function at(path: string): unknown {
  return path.split(".").reduce<unknown>((value, key) => {
    return typeof value === "object" && value !== null
      ? (value as Record<string, unknown>)[key]
      : undefined;
  }, template);
}

const FUNCTION = "Resources.MdocIssuerFunction";

describe("template.yaml", () => {
  it("is a SAM template", () => {
    expect(at("Transform")).toBe("AWS::Serverless-2016-10-31");
  });

  it("runs on nodejs26.x on arm64 without a Dynatrace layer", () => {
    expect(at("Globals.Function.Runtime")).toBe("nodejs26.x");
    expect(at("Globals.Function.Architectures")).toStrictEqual(["arm64"]);
    expect(at("Globals.Function.Layers")).toBeUndefined();
  });

  it("names the function after the environment", () => {
    expect(at(`${FUNCTION}.Properties.FunctionName`)).toStrictEqual({
      "Fn::Sub": "mdoc-issuer-${Environment}",
    });
  });

  it("uses the handler exported by src/handler/index.ts", () => {
    expect(at(`${FUNCTION}.Properties.Handler`)).toBe("index.handler");
    expect(at(`${FUNCTION}.Metadata.BuildMethod`)).toBe("esbuild");
    expect(
      at(`${FUNCTION}.Metadata.BuildProperties.EntryPoints`),
    ).toStrictEqual(["src/handler/index.ts"]);
    expect(at(`${FUNCTION}.Metadata.BuildProperties.Target`)).toBe("es2020");
    expect(at(`${FUNCTION}.Metadata.BuildProperties.MainFields`)).toBe(
      "module,main",
    );
  });

  it("has a short timeout", () => {
    expect(at(`${FUNCTION}.Properties.Timeout`)).toBe(5);
  });

  it("allows the four environments", () => {
    expect(at("Parameters.Environment.AllowedValues")).toStrictEqual([
      "dev",
      "build",
      "staging",
      "integration",
    ]);
  });

  it("lets the function sign with only the document signing key", () => {
    expect(at(`${FUNCTION}.Properties.Policies`)).toStrictEqual([
      {
        Statement: [
          {
            Sid: "SignWithDocumentSigningKey",
            Effect: "Allow",
            Action: ["kms:Sign"],
            Resource: { Ref: "DocumentSigningKeyArn" },
          },
        ],
      },
    ]);
  });

  it("requires the signing key ARN to be supplied", () => {
    expect(at("Parameters.DocumentSigningKeyArn.Type")).toBe("String");
    expect(at("Parameters.DocumentSigningKeyArn.Default")).toBeUndefined();
  });

  it("sets KMS_ENDPOINT only when an endpoint is supplied", () => {
    expect(
      at(`${FUNCTION}.Properties.Environment.Variables.KMS_ENDPOINT`),
    ).toStrictEqual({
      "Fn::If": [
        "HasKmsEndpoint",
        { Ref: "KmsEndpoint" },
        { Ref: "AWS::NoValue" },
      ],
    });
  });

  it("manages the log group with a retention period", () => {
    expect(at("Resources.MdocIssuerFunctionLogGroup.Type")).toBe(
      "AWS::Logs::LogGroup",
    );
    expect(
      at("Resources.MdocIssuerFunctionLogGroup.Properties.LogGroupName"),
    ).toStrictEqual({ "Fn::Sub": "/aws/lambda/mdoc-issuer-${Environment}" });
    expect(
      at("Resources.MdocIssuerFunctionLogGroup.Properties.RetentionInDays"),
    ).toBeDefined();
  });
});
