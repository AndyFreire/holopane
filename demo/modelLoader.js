// A glTF loader that also handles the common compressed formats (Draco
// geometry, Meshopt, KTX2 textures), so most models you download just work.
// The decoders are served by this site (copied by scripts/setup-assets.mjs),
// so loading a model never contacts another server.

import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';

/**
 * @param {import('three').WebGLRenderer} renderer
 * @param {(path:string) => string} local  turns a site path into a full URL
 */
export function createModelLoader(renderer, local) {
  const draco = new DRACOLoader().setDecoderPath(local('decoders/draco/'));
  const ktx2 = new KTX2Loader().setTranscoderPath(local('decoders/basis/')).detectSupport(renderer);
  const loader = new GLTFLoader().setDRACOLoader(draco).setKTX2Loader(ktx2).setMeshoptDecoder(MeshoptDecoder);

  /**
   * @param {string} url
   * @param {(fraction:number|null) => void} [onProgress]
   * @returns {Promise<import('three/addons/loaders/GLTFLoader.js').GLTF>}
   */
  return function load(url, onProgress) {
    return new Promise((resolve, reject) => {
      loader.load(
        url,
        resolve,
        (event) => onProgress?.(event.lengthComputable ? event.loaded / event.total : null),
        reject,
      );
    });
  };
}
