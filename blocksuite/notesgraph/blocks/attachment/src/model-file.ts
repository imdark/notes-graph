const GLTF_NAME = /\.(glb|gltf)$/i;

const GLTF_TYPES = new Set(['model/gltf-binary', 'model/gltf+json']);

/**
 * A glTF 3D model (.glb or .gltf), which the attachment block can show in a
 * 3D viewer. It goes by the file name as well as the MIME type, because
 * browsers often leave a dropped .glb's type blank or set it to
 * application/octet-stream. Other model formats (STL, OBJ) stay file cards.
 */
export function isGltfModel({ name, type }: { name: string; type: string }) {
  return GLTF_NAME.test(name.trim()) || GLTF_TYPES.has(type);
}
