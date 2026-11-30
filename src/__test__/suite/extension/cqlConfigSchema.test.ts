import { expect } from 'chai';
import * as fs from 'fs';
import * as path from 'path';

const schema = JSON.parse(
  fs.readFileSync(
    path.resolve(__dirname, '../../../../schemas/cql-config.schema.json'),
    'utf-8',
  ),
);

function findValueDescription(node: unknown): string | undefined {
  if (!node || typeof node !== 'object') {
    return undefined;
  }
  const obj = node as Record<string, unknown>;
  const props = obj['properties'] as Record<string, Record<string, unknown>> | undefined;
  if (props?.['value'] && props['name'] && props['type']) {
    return props['value']['description'] as string;
  }
  for (const child of Object.values(obj)) {
    const found = findValueDescription(child);
    if (found) {
      return found;
    }
  }
  return undefined;
}

suite('cql-config.schema.json parameter value', () => {
  // The language server compiles each value as a CQL expression, so an unquoted
  // String (HMO) is an identifier and drops every parameter for the run (#198).
  const description = findValueDescription(schema);

  test('the parameter value has a description', () => {
    expect(description).to.be.a('string');
  });

  test('the String example is a single-quoted CQL literal', () => {
    expect(description).to.include(`"'HMO'"`);
  });

  test('no unquoted String example is recommended', () => {
    expect(description).not.to.include('"HMO"');
  });
});

// No JSON-schema validator (ajv) is a devDependency, so these are structural assertions on the
// schema object plus a small walk that applies its `additionalProperties`/`enum`/`type` rules.
suite('cql-config.schema.json validation block', () => {
  const validation = schema.properties.validation;
  const packageJson = JSON.parse(
    fs.readFileSync(path.resolve(__dirname, '../../../../package.json'), 'utf-8'),
  );

  /** Minimal check of `type`, `enum`, `additionalProperties:false` and `items` for the validation block. */
  function accepts(node: any, value: unknown): boolean {
    if (node.enum && !node.enum.includes(value)) return false;
    switch (node.type) {
      case 'boolean':
        return typeof value === 'boolean';
      case 'string':
        return typeof value === 'string' && (!node.pattern || new RegExp(node.pattern).test(value));
      case 'array':
        return Array.isArray(value) && (!node.items || value.every(v => accepts(node.items, v)));
      case 'object': {
        if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
        return Object.entries(value).every(([k, v]) => {
          const child = node.properties?.[k];
          return child ? accepts(child, v) : node.additionalProperties !== false;
        });
      }
      default:
        return true;
    }
  }

  test('declares every TestCaseValidationConfig key', () => {
    expect(Object.keys(validation.properties).sort()).to.deep.equal(
      ['beforeExecute', 'downgrade', 'onSave', 'options', 'packages', 'profile', 'suppress'],
    );
    expect(Object.keys(validation.properties.options.properties).sort()).to.deep.equal(
      [
        'checkDuplicateIds',
        'checkMadieStructure',
        'checkPatientLinkage',
        'checkReferences',
        'checkRequiredFields',
        'sharedDirs',
      ],
    );
  });

  test('defaults match the code', () => {
    expect(validation.properties.onSave.default).to.equal(false);
    expect(validation.properties.beforeExecute.default).to.equal('off');
    expect(validation.properties.profile.default).to.equal('off');
    for (const key of ['checkReferences', 'checkDuplicateIds', 'checkPatientLinkage', 'checkRequiredFields', 'checkMadieStructure']) {
      expect(validation.properties.options.properties[key].default, key).to.equal(true);
    }
  });

  test('enums', () => {
    expect(validation.properties.beforeExecute.enum).to.deep.equal(['off', 'warn', 'block']);
    expect(validation.properties.profile.enum).to.deep.equal(['off', 'quick', 'full']);
  });

  test('is optional and closed at the top level and in options', () => {
    expect(schema.required ?? []).not.to.include('validation');
    expect(validation.additionalProperties).to.equal(false);
    expect(validation.properties.options.additionalProperties).to.equal(false);
  });

  test('accepts a full validation block', () => {
    expect(
      accepts(validation, {
        onSave: true,
        beforeExecute: 'block',
        options: {
          checkReferences: true,
          checkDuplicateIds: false,
          checkPatientLinkage: true,
          checkRequiredFields: false,
          checkMadieStructure: true,
          sharedDirs: ['shared', 'common'],
        },
        profile: 'full',
        suppress: ['us-core-17'],
        downgrade: ['Validation_VAL_Profile_Minimum'],
        packages: ['hl7.fhir.us.qicore#6.0.0'],
      }),
    ).to.equal(true);
  });

  test('rejects an unknown key, a bad enum, a bad type and a malformed package', () => {
    expect(accepts(validation, { onSave: true, onSafe: true })).to.equal(false);
    expect(accepts(validation, { options: { checkEverything: true } })).to.equal(false);
    expect(accepts(validation, { beforeExecute: 'always' })).to.equal(false);
    expect(accepts(validation, { profile: 'FULL' })).to.equal(false);
    expect(accepts(validation, { onSave: 'yes' })).to.equal(false);
    expect(accepts(validation, { packages: ['hl7.fhir.us.qicore'] })).to.equal(false);
  });

  test('the schema is wired to both config.json and config.jsonc', () => {
    const matches = packageJson.contributes.jsonValidation
      .filter((v: { url: string }) => v.url === './schemas/cql-config.schema.json')
      .map((v: { fileMatch: string }) => v.fileMatch);
    expect(matches).to.include('**/input/tests/config.jsonc');
    expect(matches).to.include('**/input/tests/config.json');
  });
});
