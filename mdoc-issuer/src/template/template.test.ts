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
const ROLE = "Resources.MdocIssuerFunctionRole";
const LOG_GROUP = "Resources.MdocIssuerFunctionLogGroup";

describe("template.yaml", () => {
  it("is a SAM template", () => {
    expect(at("Transform")).toBe("AWS::Serverless-2016-10-31");
  });

  it("runs on nodejs26.x on arm64 without a Dynatrace layer", () => {
    expect(at("Globals.Function.Runtime")).toBe("nodejs26.x");
    expect(at("Globals.Function.Architectures")).toStrictEqual(["arm64"]);
    expect(at("Globals.Function.Layers")).toBeUndefined();
  });

  it("names the function after the environment and the name suffix", () => {
    expect(at(`${FUNCTION}.Properties.FunctionName`)).toStrictEqual({
      "Fn::Sub": "mdoc-issuer-${Environment}${NameSuffix}",
    });
  });

  it("has an empty name suffix by default so pipeline names stay unchanged", () => {
    expect(at("Parameters.NameSuffix.Type")).toBe("String");
    expect(at("Parameters.NameSuffix.Default")).toBe("");
  });

  it("only accepts a name suffix that starts with a hyphen", () => {
    const pattern = new RegExp(
      at("Parameters.NameSuffix.AllowedPattern") as string,
    );
    expect(pattern.test("")).toBe(true);
    expect(pattern.test("-poc")).toBe(true);
    expect(pattern.test("poc")).toBe(false);
    expect(pattern.test("-Poc")).toBe(false);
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

  it("runs the function as the explicit role", () => {
    expect(at(`${FUNCTION}.Properties.Role`)).toStrictEqual({
      "Fn::GetAtt": "MdocIssuerFunctionRole.Arn",
    });
    expect(at(`${FUNCTION}.Properties.Policies`)).toBeUndefined();
    expect(at("Globals.Function.PermissionsBoundary")).toBeUndefined();
  });

  it("gives the role a fixed name built from the environment and the suffix", () => {
    expect(at(`${ROLE}.Type`)).toBe("AWS::IAM::Role");
    expect(at(`${ROLE}.Properties.RoleName`)).toStrictEqual({
      "Fn::Sub": "mdoc-issuer-${Environment}${NameSuffix}-lambda-role",
    });
  });

  it("lets only the Lambda service assume the role", () => {
    expect(at(`${ROLE}.Properties.AssumeRolePolicyDocument`)).toStrictEqual({
      Version: "2012-10-17",
      Statement: [
        {
          Effect: "Allow",
          Principal: { Service: "lambda.amazonaws.com" },
          Action: "sts:AssumeRole",
        },
      ],
    });
  });

  it("applies the permissions boundary to the role only when one is supplied", () => {
    expect(at(`${ROLE}.Properties.PermissionsBoundary`)).toStrictEqual({
      "Fn::If": [
        "UsePermissionsBoundary",
        { Ref: "PermissionsBoundary" },
        { Ref: "AWS::NoValue" },
      ],
    });
  });

  it("lets the role write only to its own log group and sign with only the document signing key", () => {
    const policies = at(`${ROLE}.Properties.Policies`) as {
      PolicyDocument: { Statement: unknown[] };
    }[];
    expect(policies).toHaveLength(1);
    expect(policies[0]?.PolicyDocument.Statement).toStrictEqual([
      {
        Sid: "WriteToOwnLogGroup",
        Effect: "Allow",
        Action: ["logs:CreateLogStream", "logs:PutLogEvents"],
        Resource: {
          "Fn::Sub": "${MdocIssuerFunctionLogGroup.Arn}:*",
        },
      },
      {
        Sid: "SignWithDocumentSigningKey",
        Effect: "Allow",
        Action: ["kms:Sign"],
        Resource: { Ref: "DocumentSigningKeyArn" },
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
    expect(at(`${LOG_GROUP}.Type`)).toBe("AWS::Logs::LogGroup");
    expect(at(`${LOG_GROUP}.Properties.LogGroupName`)).toStrictEqual({
      "Fn::Sub": "/aws/lambda/mdoc-issuer-${Environment}${NameSuffix}",
    });
    expect(at(`${LOG_GROUP}.Properties.RetentionInDays`)).toBeDefined();
  });
});
