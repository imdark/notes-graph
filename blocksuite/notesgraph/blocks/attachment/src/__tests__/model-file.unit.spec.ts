import { describe, expect, test } from 'vitest';

import { isGltfModel } from '../model-file';

describe('isGltfModel', () => {
  test('matches .glb and .gltf by name when the browser left the type blank', () => {
    expect(isGltfModel({ name: 'Box.glb', type: '' })).toBe(true);
    expect(isGltfModel({ name: 'scene.gltf', type: '' })).toBe(true);
    expect(isGltfModel({ name: 'CHAIR.GLB', type: '' })).toBe(true);
    expect(
      isGltfModel({ name: 'Box.glb', type: 'application/octet-stream' })
    ).toBe(true);
  });

  test('matches the glTF MIME types whatever the name', () => {
    expect(isGltfModel({ name: 'k3j9', type: 'model/gltf-binary' })).toBe(true);
    expect(isGltfModel({ name: 'k3j9', type: 'model/gltf+json' })).toBe(true);
  });

  test('leaves other files, STL included, to the file card', () => {
    expect(isGltfModel({ name: 'part.stl', type: 'model/stl' })).toBe(false);
    expect(isGltfModel({ name: 'mesh.obj', type: '' })).toBe(false);
    expect(isGltfModel({ name: 'Box.glb.zip', type: '' })).toBe(false);
    expect(isGltfModel({ name: 'glb', type: '' })).toBe(false);
    expect(isGltfModel({ name: 'Plan.pdf', type: 'application/pdf' })).toBe(
      false
    );
  });
});
