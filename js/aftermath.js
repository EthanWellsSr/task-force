// Temporary damage for the end-of-match flyover. Work from world positions
// so wall panels, windows, trim and their shadows move together even when
// the render batches cut across buildings.
const Aftermath = (() => {
  const vertex = `
    vec4 site = vec4(transformed,1.);
    #ifdef USE_INSTANCING
      site = instanceMatrix * site;
    #endif
    site = modelMatrix * site;
    vec2 radial = site.xz - epicenter;
    float dist = length(radial);
    float pulse = smoothstep(0.,.17,front - dist/reach);
    float cell = fract(sin(dot(floor(site.xz/5.),vec2(12.98,78.23))) * 4375.54);
    float loss = pulse * (1.-smoothstep(.32,.81,dist/reach));
    // Retain foundations and leave a broken skyline at the far edge.
    float rise = max(0.,site.y-.15);
    site.y -= rise * loss * (.72+.26*cell);
    site.xz += radial/max(1.,dist) * loss * rise * (.19+.42*cell);
    damage = loss;
    vec4 mvPosition = viewMatrix * site;
    gl_Position = projectionMatrix * mvPosition;
  `;

  function collapse(roots,cloud,front,height) {
    const originals=[], replacements=new Map();
    const uniforms={
      front, reach:{value:height},
      epicenter:{value:new THREE.Vector2(cloud.position.x,cloud.position.z)},
    };
    function deform(shader) {
      Object.assign(shader.uniforms,uniforms);
      shader.vertexShader='uniform vec2 epicenter; uniform float reach,front; varying float damage;\n'
        +shader.vertexShader.replace('#include <project_vertex>',vertex);
    }
    const depth=new THREE.MeshDepthMaterial({depthPacking:THREE.RGBADepthPacking});
    depth.onBeforeCompile=deform;
    function damaged(source) {
      if (replacements.has(source)) return replacements.get(source);
      const copy=source.clone();
      copy.onBeforeCompile=shader=>{
        deform(shader);
        shader.fragmentShader='varying float damage;\n'+shader.fragmentShader.replace(
          '#include <envmap_fragment>',`#include <envmap_fragment>
          outgoingLight=mix(outgoingLight,vec3(dot(outgoingLight,vec3(.3,.59,.11)))*vec3(.23,.19,.16),damage);`);
      };
      replacements.set(source,copy);
      return copy;
    }
    for(const root of roots) root.traverseVisible(mesh=>{
      const mat=mesh.material;
      if (!mesh.isMesh || !(mat?.isMeshLambertMaterial || mat?.isMeshPhongMaterial)) return;
      originals.push([mesh,mat,mesh.customDepthMaterial]);
      mesh.material=damaged(mat);
      if (mesh.castShadow) mesh.customDepthMaterial=depth;
    });
    return () => {
      for(const [mesh,mat,oldDepth] of originals) {
        mesh.material=mat;
        mesh.customDepthMaterial=oldDepth;
      }
      for(const mat of replacements.values()) mat.dispose();
      depth.dispose();
    };
  }

  return {collapse};
})();
