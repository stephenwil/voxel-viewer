import { test } from 'bun:test';
import assert from 'node:assert/strict';
import * as VoxelCore from '../src/core';

const enc = (text: string) => new TextEncoder().encode(text);
const CORE_NS = 'http://schemas.microsoft.com/3dmanufacturing/core/2015/02';
const PROD_NS = 'http://schemas.microsoft.com/3dmanufacturing/production/2015/06';

function triangleMesh(id: number, x0: number) {
  return `<object id="${id}" type="model"><mesh><vertices>
    <vertex x="${x0}" y="0" z="0"/><vertex x="${x0 + 1}" y="0" z="0"/><vertex x="${x0}" y="1" z="0"/>
  </vertices><triangles><triangle v1="0" v2="1" v3="2"/></triangles></mesh></object>`;
}

function orcaFiles({ partExtruders = ['3', '2'] as (string | null)[], objectExtruder = null as string | null } = {}) {
  const parts = partExtruders.map((extruder, i) =>
    `<part id="${i + 1}" subtype="normal_part"><metadata key="name" value="part${i + 1}"/>` +
    (extruder ? `<metadata key="extruder" value="${extruder}"/>` : '') + '</part>').join('');
  return {
    '_rels/.rels': enc('<Relationships><Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>'),
    '3D/3dmodel.model': enc(`<?xml version="1.0"?><model unit="millimeter" xmlns="${CORE_NS}" xmlns:p="${PROD_NS}" requiredextensions="p">
      <resources><object id="4" type="model"><components>
        <component p:path="/3D/Objects/o.model" objectid="1" transform="1 0 0 0 1 0 0 0 1 0 0 0"/>
        <component p:path="/3D/Objects/o.model" objectid="2" transform="1 0 0 0 1 0 0 0 1 0 0 0"/>
      </components></object></resources>
      <build><item objectid="4" transform="1 0 0 0 1 0 0 0 1 110 110 0" printable="1"/></build></model>`),
    '3D/Objects/o.model': enc(`<?xml version="1.0"?><model unit="millimeter" xmlns="${CORE_NS}"><resources>
      ${triangleMesh(1, 0)}${triangleMesh(2, 5)}</resources></model>`),
    'Metadata/model_settings.config': enc(`<?xml version="1.0"?><config><object id="4">
      <metadata key="name" value="thing"/>` +
      (objectExtruder ? `<metadata key="extruder" value="${objectExtruder}"/>` : '') +
      `${parts}</object></config>`),
    'Metadata/project_settings.config': enc(JSON.stringify({
      filament_colour: ['#FFFFFF', '#00A66F', '#292A2A', '#F1E9D2'],
      nozzle_diameter: ['0.4'],
      line_width: '0.42',
      layer_height: '0.2',
      initial_layer_print_height: '0.25',
      printer_model: 'Flashforge AD5X',
    })),
  };
}

test('orca style parts', () => {
  const { parts, settings } = VoxelCore.read3mf(orcaFiles());
  assert.equal(parts.length, 2);
  assert.deepEqual(parts.map((p) => p.slot), [3, 2]);
  assert.deepEqual(parts.map((p) => p.color), ['#292A2A', '#00A66F']);
  assert.deepEqual(parts.map((p) => p.name), ['part1', 'part2']);
  assert.equal(parts[0].triangles[0], 110);
  assert.equal(parts[0].triangles[1], 110);
  assert.equal(parts[1].triangles[0], 115);
  assert.deepEqual(settings,
    { nozzle: 0.4, lineWidth: 0.42, layerHeight: 0.2, firstLayer: 0.25, printerModel: 'Flashforge AD5X' });
});

test('object extruder fallback', () => {
  const withObject = VoxelCore.read3mf(orcaFiles({ partExtruders: [null, '3'], objectExtruder: '2' }));
  assert.deepEqual(withObject.parts.map((p) => p.slot), [2, 3]);
  const withNothing = VoxelCore.read3mf(orcaFiles({ partExtruders: [null, null] }));
  assert.deepEqual(withNothing.parts.map((p) => p.slot), [1, 1]);
});

test('plain 3mf basematerials', () => {
  const files = {
    '3D/3dmodel.model': enc(`<model unit="millimeter" xmlns="${CORE_NS}"><resources>
      <basematerials id="9"><base name="red" displaycolor="#FF0000FF"/><base name="blue" displaycolor="#0000FF"/></basematerials>
      <object id="1" type="model" pid="9" pindex="0"><mesh><vertices>
        <vertex x="0" y="0" z="0"/><vertex x="1" y="0" z="0"/><vertex x="0" y="1" z="0"/>
      </vertices><triangles><triangle v1="0" v2="1" v3="2"/></triangles></mesh></object>
      </resources><build><item objectid="1"/></build></model>`),
  };
  const { parts, settings } = VoxelCore.read3mf(files);
  assert.equal(parts.length, 1);
  assert.equal(parts[0].color, '#FF0000');
  assert.equal(settings, null);
});

test('inch unit', () => {
  const files = {
    '3D/3dmodel.model': enc(`<model unit="inch" xmlns="${CORE_NS}"><resources>${triangleMesh(1, 1)}</resources>
      <build><item objectid="1"/></build></model>`),
  };
  const { parts } = VoxelCore.read3mf(files);
  assert.ok(Math.abs(parts[0].triangles[0] - 25.4) < 1e-4);
});

test('no mesh', () => {
  const files = {
    '3D/3dmodel.model': enc(`<model unit="millimeter" xmlns="${CORE_NS}"><resources>
      <object id="1" type="model"><components></components></object></resources>
      <build><item objectid="1"/></build></model>`),
  };
  assert.throws(() => VoxelCore.read3mf(files), /No mesh found in this 3MF/);
});

test('scanTags reads namespaced attributes', () => {
  const tags = VoxelCore.scanTags('<a><component p:path="/x.model" objectid="2"/></a>', 'component');
  assert.equal(tags.length, 1);
  assert.equal(tags[0].attrs['p:path'], '/x.model');
  assert.equal(tags[0].selfClosing, true);
});
