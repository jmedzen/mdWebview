// 白骨觀頁只用到的 three.js 部分；打包成全域 THREE（vendor/three/three-bones.min.js）。
export {
  WebGLRenderer, Scene, PerspectiveCamera, Group, HemisphereLight, DirectionalLight,
  BufferGeometry, BufferAttribute, MeshStandardMaterial, Mesh, Color, Vector2, Vector3,
  Box3, Spherical, Raycaster
} from 'three';
export { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
