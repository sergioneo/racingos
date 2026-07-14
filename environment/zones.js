import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { Grandstand, PitBuilding } from '../grandstand.js';
import { SafeBarrier } from '../tecpro-barrier.js';
import { ROADWAY_LAYERS, SURFACE_LAYERS } from '../layers.js';
import { mergeGroupByMaterial } from './merge-utils.js';

export function addGantryZone(zone) {
  const left = zone.left || zone.supports?.left;
  const right = zone.right || zone.supports?.right;
  if (!left || !right) return;

  const dx = right.x - left.x;
  const dz = right.z - left.z;
  const spanLength = Math.sqrt(dx * dx + dz * dz);
  if (spanLength < 2) return;

  const ux = dx / spanLength;
  const uz = dz / spanLength;
  const normalX = -uz;
  const normalZ = ux;
  const midpoint = {
    x: (left.x + right.x) * 0.5,
    z: (left.z + right.z) * 0.5,
  };

  const leftGround = this.track?.getElevationAt
    ? this.track.getElevationAt(left.x, left.z).y
    : (left.y || 0);
  const rightGround = this.track?.getElevationAt
    ? this.track.getElevationAt(right.x, right.z).y
    : (right.y || 0);
  const clearance = zone.clearance || 7.2;
  const crossbarY = Math.max(leftGround, rightGround) + clearance;
  const style = zone.style || zone.kind || 'sign';
  const isBridge = style === 'bridge' || style === 'pedestrianBridge';
  const postThickness = zone.postThickness || 0.45;
  const beamHeight = zone.beamHeight || (isBridge ? 0.28 : 0.45);
  const beamDepth = zone.beamDepth || (isBridge ? 0.28 : 0.55);
  const overhang = zone.overhang ?? 1.2;
  const panelHeight = zone.panel?.height || zone.panelHeight || 2.2;
  const bridgeDepth = zone.depth || zone.width || zone.bridgeWidth || (isBridge ? 7.41 : beamDepth);
  const bridgeHeight = zone.bridgeHeight || 2.2;
  const floorThickness = zone.floorThickness || 0.22;
  const roofThickness = zone.roofThickness || 0.18;
  const panelWidth = Math.min(
    zone.panel?.width || spanLength - 2.0,
    Math.max(2, spanLength - 1.0)
  );
  const bridgeFloorY = crossbarY;
  const bridgeRoofY = bridgeFloorY + bridgeHeight;
  const panelY = isBridge
    ? bridgeFloorY + bridgeHeight * 0.5
    : crossbarY - beamHeight * 0.5 - panelHeight * 0.55;
  const frameColor = new THREE.Color(zone.frameColor || '#242424');
  const panelBackColor = new THREE.Color(zone.panel?.backColor || zone.panelBackColor || (isBridge ? '#d8e5e8' : '#111111'));

  const frameMat = new THREE.MeshStandardMaterial({
    color: frameColor,
    roughness: 0.75,
    metalness: 0.05,
  });
  const panelBackMat = new THREE.MeshStandardMaterial({
    color: panelBackColor,
    roughness: 0.85,
    metalness: 0.0,
    side: THREE.DoubleSide,
  });
  const sponsorMat = this._getGantryPanelMaterial(zone);
  const glassMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(zone.glassColor || '#b8dce0'),
    roughness: 0.18,
    metalness: 0.0,
    transparent: true,
    opacity: zone.glassOpacity ?? 0.38,
    side: THREE.DoubleSide,
  });
  const group = new THREE.Group();
  group.userData.subsystem = 'trackside';
  group.userData.subsystem = 'trackside';
  group.name = zone.name || 'Gantry';

  const spanQuat = new THREE.Quaternion().setFromUnitVectors(
    new THREE.Vector3(1, 0, 0),
    new THREE.Vector3(ux, 0, uz)
  );

  const addPost = (point, groundY) => {
    const height = Math.max(1, crossbarY - groundY);
    const baseMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(zone.baseColor || '#b9b3a8'),
      roughness: 0.9,
      metalness: 0.0,
    });
    const plinthWidth = zone.plinthWidth || (isBridge ? 3.2 : postThickness * 2.6);
    const plinthDepth = zone.plinthDepth || (isBridge ? 1.55 : postThickness * 2.6);
    const plinthHeight = zone.plinthHeight || (isBridge ? 0.42 : 0.18);

    const plinth = new THREE.Mesh(
      new THREE.BoxGeometry(plinthWidth, plinthHeight, plinthDepth),
      baseMat
    );
    plinth.position.set(point.x, groundY + plinthHeight * 0.5, point.z);
    plinth.quaternion.copy(spanQuat);
    plinth.castShadow = true;
    plinth.receiveShadow = true;
    group.add(plinth);

    if (!isBridge) {
      const post = new THREE.Mesh(
        new THREE.BoxGeometry(postThickness, height, postThickness),
        frameMat
      );
      post.position.set(point.x, groundY + height / 2, point.z);
      post.castShadow = true;
      post.receiveShadow = true;
      group.add(post);
      return;
    }

    const columnHeight = Math.max(1, crossbarY - groundY - plinthHeight);
    const columnY = groundY + plinthHeight + columnHeight * 0.5;
    const columnThickness = zone.columnThickness || Math.max(0.34, postThickness * 0.9);
    const columnSpacing = zone.columnSpacing || Math.min(bridgeDepth * 0.46, 2.9);
    for (const side of [-1, 1]) {
      const column = new THREE.Mesh(
        new THREE.BoxGeometry(columnThickness, columnHeight, columnThickness),
        frameMat
      );
      column.position.set(
        point.x + normalX * side * columnSpacing * 0.5,
        columnY,
        point.z + normalZ * side * columnSpacing * 0.5
      );
      column.quaternion.copy(spanQuat);
      column.castShadow = true;
      column.receiveShadow = true;
      group.add(column);
    }

    const addLocalBox = (width, heightBox, depth, y, localX = 0, localZ = 0, material = frameMat) => {
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(width, heightBox, depth), material);
      mesh.position.set(
        point.x + ux * localX + normalX * localZ,
        y,
        point.z + uz * localX + normalZ * localZ
      );
      mesh.quaternion.copy(spanQuat);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      group.add(mesh);
    };

    addLocalBox(plinthWidth * 1.05, 0.18, 0.32, groundY + plinthHeight + 0.12);
    addLocalBox(plinthWidth * 1.05, 0.22, 0.42, crossbarY - 0.18);
    addLocalBox(0.16, columnHeight * 0.72, 0.16, groundY + plinthHeight + columnHeight * 0.5, 0, 0);

    const addBrace = (fromSide, toSide) => {
      const from = new THREE.Vector3(
        point.x + normalX * fromSide * columnSpacing * 0.5,
        groundY + plinthHeight + columnHeight * 0.22,
        point.z + normalZ * fromSide * columnSpacing * 0.5
      );
      const to = new THREE.Vector3(
        point.x + normalX * toSide * columnSpacing * 0.5,
        groundY + plinthHeight + columnHeight * 0.78,
        point.z + normalZ * toSide * columnSpacing * 0.5
      );
      const direction = new THREE.Vector3().subVectors(to, from);
      const brace = new THREE.Mesh(
        new THREE.BoxGeometry(0.14, direction.length(), 0.14),
        frameMat
      );
      brace.position.copy(from).add(to).multiplyScalar(0.5);
      brace.quaternion.setFromUnitVectors(
        new THREE.Vector3(0, 1, 0),
        direction.normalize()
      );
      brace.castShadow = true;
      brace.receiveShadow = true;
      group.add(brace);
    };

    for (const slope of [-1, 1]) {
      const brace = new THREE.Mesh(
        new THREE.BoxGeometry(plinthWidth * 0.82, 0.13, 0.13),
        frameMat
      );
      brace.position.set(
        point.x,
        groundY + plinthHeight + columnHeight * (slope < 0 ? 0.38 : 0.62),
        point.z
      );
      brace.quaternion.copy(spanQuat);
      brace.castShadow = true;
      brace.receiveShadow = true;
      group.add(brace);
    }
    addBrace(-1, 1);
    addBrace(1, -1);
  };

  const supportMode = zone.supportMode || zone.supports?.mode || 'both';
  const addLeftSupport = supportMode !== 'rightOnly' && supportMode !== 'none';
  const addRightSupport = supportMode !== 'leftOnly' && supportMode !== 'none';
  if (addLeftSupport) addPost(left, leftGround);
  if (addRightSupport) addPost(right, rightGround);

  const addSpanBox = (length, height, depth, y, offsetNormal = 0, material = frameMat) => {
    const box = new THREE.Mesh(new THREE.BoxGeometry(length, height, depth), material);
    box.position.set(
      midpoint.x + normalX * offsetNormal,
      y,
      midpoint.z + normalZ * offsetNormal
    );
    box.quaternion.copy(spanQuat);
    box.castShadow = true;
    box.receiveShadow = true;
    group.add(box);
  };

  if (isBridge) {
    addSpanBox(spanLength + overhang * 2, floorThickness, bridgeDepth, bridgeFloorY, 0, frameMat);
    addSpanBox(spanLength + overhang * 2, roofThickness, bridgeDepth, bridgeRoofY, 0, frameMat);

    const railY = bridgeFloorY + bridgeHeight * 0.5;
    const chordHeight = 0.18;
    const sponsorPanelHeight = Math.min(panelHeight, Math.max(0.5, bridgeHeight - 0.25));
    const sidePanelHeight = Math.min(sponsorPanelHeight + 0.18, Math.max(0.5, bridgeHeight - 0.12));
    const sponsorAspectRatio = zone.panel?.aspectRatio || zone.aspectRatio || 5;
    const sponsorFaceWidth = Math.min(
      panelWidth * 0.72,
      sponsorPanelHeight * sponsorAspectRatio
    );
    for (const side of [-1, 1]) {
      const sideOffset = side * bridgeDepth * 0.5;
      const panelOffset = sideOffset + side * 0.28;
      addSpanBox(spanLength + overhang * 2, chordHeight, beamDepth, bridgeFloorY + 0.42, sideOffset, frameMat);
      addSpanBox(spanLength + overhang * 2, chordHeight, beamDepth, bridgeRoofY - 0.38, sideOffset, frameMat);

      // Use sponsor background color for panelBack to avoid white/gray showing around poster
      const shouldRepeat = zone.panel?.repeatSponsors || zone.repeatSponsors;
      let panelBackMaterial = panelBackMat;
      if (sponsorMat) {
        // Get brand color from sponsor material userData or use white as fallback
        const brandColor = sponsorMat.userData?.brandColor || 0xffffff;
        // Create a matching background panel using sponsor's background color
        panelBackMaterial = new THREE.MeshBasicMaterial({
          color: brandColor,
          side: THREE.FrontSide,
        });
        // Register panelBack to be updated when sponsor texture loads
        sponsorMat.userData = sponsorMat.userData || {};
        sponsorMat.userData.panelBacks = sponsorMat.userData.panelBacks || [];
        sponsorMat.userData.panelBacks.push(panelBackMaterial);
      }
      
      const panelBack = new THREE.Mesh(
        new THREE.PlaneGeometry(panelWidth, sidePanelHeight),
        panelBackMaterial
      );
      const xAxis = new THREE.Vector3(side > 0 ? ux : -ux, 0, side > 0 ? uz : -uz);
      const yAxis = new THREE.Vector3(0, 1, 0);
      const zAxis = new THREE.Vector3(side > 0 ? normalX : -normalX, 0, side > 0 ? normalZ : -normalZ);
      const basis = new THREE.Matrix4().makeBasis(xAxis, yAxis, zAxis);
      panelBack.quaternion.setFromRotationMatrix(basis);
      panelBack.position.set(
        midpoint.x + normalX * panelOffset,
        railY,
        midpoint.z + normalZ * panelOffset
      );
      panelBack.castShadow = false;
      panelBack.receiveShadow = false;
      group.add(panelBack);

      const addSponsorFace = (xOffset, width, material = sponsorMat || panelBackMat) => {
        const sponsorFace = new THREE.Mesh(
          new THREE.PlaneGeometry(width, sponsorPanelHeight),
          material
        );
        sponsorFace.quaternion.copy(panelBack.quaternion);
        sponsorFace.position.set(
          midpoint.x + ux * xOffset + normalX * (panelOffset + side * 0.03),
          railY,
          midpoint.z + uz * xOffset + normalZ * (panelOffset + side * 0.03)
        );
        sponsorFace.castShadow = false;
        sponsorFace.receiveShadow = false;
        group.add(sponsorFace);
      };

      if (shouldRepeat) {
        // Use minimal gap when we have matching background to avoid visible seams
        const repeatGap = zone.panel?.repeatGap ?? zone.repeatGap ?? 0.02;
        const repeatCount = Math.max(1, Math.floor((panelWidth + repeatGap) / (sponsorFaceWidth + repeatGap)));
        const totalSponsorWidth = repeatCount * sponsorFaceWidth + (repeatCount - 1) * repeatGap;
        for (let i = 0; i < repeatCount; i++) {
          const xOffset = -totalSponsorWidth * 0.5 + sponsorFaceWidth * 0.5 + i * (sponsorFaceWidth + repeatGap);
          addSponsorFace(xOffset, sponsorFaceWidth);
        }
      } else {
        addSponsorFace(0, sponsorFaceWidth);
      }
    }

    const bayCount = Math.max(4, Math.floor(spanLength / 5));
    for (let i = 0; i <= bayCount; i++) {
      const t = i / bayCount - 0.5;
      const x = midpoint.x + ux * (spanLength + overhang * 1.4) * t;
      const z = midpoint.z + uz * (spanLength + overhang * 1.4) * t;

      for (const side of [-1, 1]) {
        const sideOffset = side * bridgeDepth * 0.5;
        const upright = new THREE.Mesh(
          new THREE.BoxGeometry(0.16, bridgeHeight, 0.18),
          frameMat
        );
        upright.position.set(
          x + normalX * sideOffset,
          bridgeFloorY + bridgeHeight * 0.5,
          z + normalZ * sideOffset
        );
        upright.quaternion.copy(spanQuat);
        upright.castShadow = true;
        upright.receiveShadow = true;
        group.add(upright);
      }

      if (i < bayCount) {
        const nextT = (i + 1) / bayCount - 0.5;
        const x2 = midpoint.x + ux * (spanLength + overhang * 1.4) * nextT;
        const z2 = midpoint.z + uz * (spanLength + overhang * 1.4) * nextT;
        const bayLen = Math.hypot(x2 - x, z2 - z);
        const bayMidX = (x + x2) * 0.5;
        const bayMidZ = (z + z2) * 0.5;
        const diagLen = Math.sqrt(bayLen * bayLen + bridgeHeight * bridgeHeight);
        const diagAngle = Math.atan2(bridgeHeight, bayLen);
        for (const side of [-1, 1]) {
          for (const slope of [-1, 1]) {
            const diag = new THREE.Mesh(
              new THREE.BoxGeometry(diagLen, 0.11, 0.11),
              frameMat
            );
            diag.position.set(
              bayMidX + normalX * side * bridgeDepth * 0.5,
              bridgeFloorY + bridgeHeight * 0.5,
              bayMidZ + normalZ * side * bridgeDepth * 0.5
            );
            diag.quaternion.copy(spanQuat);
            diag.rotateZ(diagAngle * slope);
            diag.castShadow = true;
            diag.receiveShadow = true;
            group.add(diag);
          }
        }
      }
    }

    const roofBayCount = Math.max(4, Math.floor(spanLength / 6));
    for (let i = 0; i <= roofBayCount; i++) {
      const t = i / roofBayCount - 0.5;
      const roofRib = new THREE.Mesh(
        new THREE.BoxGeometry(0.14, 0.14, bridgeDepth),
        frameMat
      );
      roofRib.position.set(
        midpoint.x + ux * panelWidth * t,
        bridgeRoofY + 0.12,
        midpoint.z + uz * panelWidth * t
      );
      roofRib.quaternion.copy(spanQuat);
      roofRib.castShadow = true;
      roofRib.receiveShadow = true;
      group.add(roofRib);
    }

    const roofGlass = new THREE.Mesh(
      new THREE.BoxGeometry(panelWidth, 0.05, bridgeDepth * 0.82),
      glassMat
    );
    roofGlass.position.set(midpoint.x, bridgeRoofY + 0.16, midpoint.z);
    roofGlass.quaternion.copy(spanQuat);
    roofGlass.castShadow = false;
    roofGlass.receiveShadow = true;
    group.add(roofGlass);

    const stairLength = zone.stairLength || 7.5;
    const stairWidth = Math.min(bridgeDepth * 0.72, zone.stairWidth || 2.2);
    const stairSide = zone.stairSide || -1;
    const stairMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(zone.stairColor || '#1f2428'),
      roughness: 0.78,
      metalness: 0.05,
    });
    for (const end of [-1, 1]) {
      const endPoint = end < 0 ? left : right;
      const groundY = end < 0 ? leftGround : rightGround;
      const endX = ux * end;
      const endZ = uz * end;
      const sideX = normalX * stairSide;
      const sideZ = normalZ * stairSide;
      const upperX = endPoint.x + endX * (overhang + 0.85) + sideX * (bridgeDepth * 0.33);
      const upperZ = endPoint.z + endZ * (overhang + 0.85) + sideZ * (bridgeDepth * 0.33);
      const lowerX = upperX + sideX * stairLength;
      const lowerZ = upperZ + sideZ * stairLength;
      const stairAngle = Math.atan2(sideZ, sideX);

      const addStairBox = (x, y, z, width, heightBox, depth, material = stairMat, angle = stairAngle) => {
        const mesh = new THREE.Mesh(new THREE.BoxGeometry(width, heightBox, depth), material);
        mesh.position.set(x, y, z);
        mesh.rotation.y = -angle;
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        group.add(mesh);
        return mesh;
      };

      const groundPad = addStairBox(
        lowerX,
        groundY + 0.08,
        lowerZ,
        stairWidth + 0.9,
        0.16,
        2.6,
        frameMat
      );
      groundPad.material = new THREE.MeshStandardMaterial({
        color: new THREE.Color(zone.baseColor || '#b9b3a8'),
        roughness: 0.9,
        metalness: 0.0,
      });

      const upperLanding = addStairBox(
        upperX,
        bridgeFloorY - 0.08,
        upperZ,
        stairWidth + 0.55,
        0.18,
        2.2
      );
      const lowerLanding = addStairBox(
        lowerX,
        groundY + 0.42,
        lowerZ,
        stairWidth + 0.45,
        0.18,
        1.9
      );

      const stair = new THREE.Mesh(
        new THREE.BoxGeometry(stairLength, 0.18, stairWidth),
        stairMat
      );
      stair.position.set(
        (upperX + lowerX) * 0.5,
        (groundY + 0.42 + bridgeFloorY) * 0.5,
        (upperZ + lowerZ) * 0.5
      );
      stair.rotation.y = -stairAngle;
      stair.rotation.z = -Math.atan2(bridgeFloorY - groundY - 0.42, stairLength);
      stair.castShadow = true;
      stair.receiveShadow = true;
      group.add(stair);

      const postHeight = bridgeFloorY - groundY;
      for (const localZ of [-1, 1]) {
        for (const localX of [-0.42, 0.42]) {
          addStairBox(
            upperX + sideX * localX + endX * localZ * (stairWidth * 0.36),
            groundY + postHeight * 0.5,
            upperZ + sideZ * localX + endZ * localZ * (stairWidth * 0.36),
            0.16,
            postHeight,
            0.16
          );
        }
      }

      const railY = (groundY + bridgeFloorY) * 0.5 + 0.75;
      for (const side of [-1, 1]) {
        addStairBox(
          (upperX + lowerX) * 0.5 + endX * side * stairWidth * 0.5,
          railY,
          (upperZ + lowerZ) * 0.5 + endZ * side * stairWidth * 0.5,
          stairLength,
          0.12,
          0.12
        );
      }

      upperLanding.name = `${group.name} upper stair landing`;
      lowerLanding.name = `${group.name} lower stair landing`;
    }
  } else {
    addSpanBox(spanLength + overhang * 2, beamHeight, beamDepth, crossbarY);
    addSpanBox(panelWidth + 0.4, 0.22, 0.35, panelY + panelHeight * 0.5 + 0.18);
    addSpanBox(panelWidth + 0.4, 0.22, 0.35, panelY - panelHeight * 0.5 - 0.18);

    const verticalCount = Math.max(2, Math.floor(panelWidth / 8));
    for (let i = 0; i <= verticalCount; i++) {
      const t = i / verticalCount - 0.5;
      const x = midpoint.x + ux * panelWidth * t;
      const z = midpoint.z + uz * panelWidth * t;
      const upright = new THREE.Mesh(
        new THREE.BoxGeometry(0.18, panelHeight + 0.3, 0.28),
        frameMat
      );
      upright.position.set(x, panelY, z);
      upright.quaternion.copy(spanQuat);
      upright.castShadow = true;
      upright.receiveShadow = true;
      group.add(upright);
    }
  }

  if (!isBridge) {
    const faceOffset = (zone.panelThickness || 0.08) * 0.5;
    const faces = zone.faces || 'both';
    const addPanelFace = (side) => {
      const front = side === 1;
      const xAxis = new THREE.Vector3(front ? ux : -ux, 0, front ? uz : -uz);
      const yAxis = new THREE.Vector3(0, 1, 0);
      const zAxis = new THREE.Vector3(front ? normalX : -normalX, 0, front ? normalZ : -normalZ);
      const basis = new THREE.Matrix4().makeBasis(xAxis, yAxis, zAxis);
      const quat = new THREE.Quaternion().setFromRotationMatrix(basis);

      const panel = new THREE.Mesh(
        new THREE.PlaneGeometry(panelWidth, panelHeight),
        sponsorMat || panelBackMat
      );
      panel.position.set(
        midpoint.x + normalX * faceOffset * side,
        panelY,
        midpoint.z + normalZ * faceOffset * side
      );
      panel.quaternion.copy(quat);
      panel.castShadow = false;
      panel.receiveShadow = false;
      group.add(panel);
    };

    if (faces === 'front' || faces === 'both') addPanelFace(1);
    if (faces === 'back' || faces === 'both') addPanelFace(-1);
  }

  if (zone.debug !== false) {
    const supportInfo = (point) => ({
      onTrack: Boolean(this.track?.isOnTrack?.(point.x, point.z)),
      edgeDistance: this.track?.getDistanceToTrackEdge
        ? Number(this.track.getDistanceToTrackEdge(point.x, point.z).toFixed(2))
        : null,
      pitServiceCorridor: this._isPitServiceCorridor(point.x, point.z, 0),
    });
    console.log('Gantry placement:', {
      name: group.name,
      left: { x: Number(left.x.toFixed(2)), z: Number(left.z.toFixed(2)), ...supportInfo(left) },
      right: { x: Number(right.x.toFixed(2)), z: Number(right.z.toFixed(2)), ...supportInfo(right) },
      span: Number(spanLength.toFixed(2)),
      clearance,
      depth: Number(bridgeDepth.toFixed(2)),
      panelWidth: Number(panelWidth.toFixed(2)),
    });
  }

  // Collapse this gantry's many small frame/panel/stair meshes (a bridge gantry
  // builds 100+) into one merged mesh per material — the second-biggest trackside
  // draw-call win after viewing/support zones. Static + no name lookups on children.
  mergeGroupByMaterial(group);
  this.scene.add(group);
}

export function _getGantryPanelMaterial(zone) {
  const sponsorPath = zone.panel?.sponsor || zone.sponsor;
  const sponsorIndex = zone.panel?.sponsorIndex ?? zone.sponsorIndex;
  let texturePath = sponsorPath;

  if (!texturePath && sponsorIndex !== undefined) {
    const idx = Math.abs(sponsorIndex) % SafeBarrier.DEFAULT_SPONSORS.length;
    texturePath = SafeBarrier.DEFAULT_SPONSORS[idx];
  }

  if (!texturePath && (zone.panel?.text || zone.text)) {
    return new THREE.MeshBasicMaterial({
      map: this._createGantryTextTexture(zone.panel?.text || zone.text, zone.panel?.backColor || '#111111'),
      side: THREE.FrontSide,
    });
  }

  if (!texturePath) {
    const hash = Array.from(zone.name || 'gantry').reduce((acc, char) => acc + char.charCodeAt(0), 0);
    texturePath = SafeBarrier.DEFAULT_SPONSORS[hash % SafeBarrier.DEFAULT_SPONSORS.length];
  }

  texturePath = this._getGantrySponsorTextureVariant(texturePath, zone);

  this._gantryPanelMaterials = this._gantryPanelMaterials || new Map();
  if (this._gantryPanelMaterials.has(texturePath)) {
    return this._gantryPanelMaterials.get(texturePath);
  }

  const texture = new THREE.TextureLoader().load(texturePath);
  texture.colorSpace = THREE.SRGBColorSpace;
  const material = new THREE.MeshBasicMaterial({
    map: texture,
    side: THREE.FrontSide,
    color: 0xffffff, // Keep white so texture displays correctly
  });
  
  // Get brand color for panelBack (textures have white backgrounds baked in)
  const brandColor = this._getSponsorBrandColor(texturePath);
  if (brandColor) {
    material.userData = material.userData || {};
    material.userData.brandColor = brandColor;
  } else {
    // Extract background color from texture once loaded (fallback for unknown sponsors)
    texture.addEventListener('load', () => {
      const bgColor = this._extractTextureBackgroundColor(texture);
      if (bgColor) {
        material.userData = material.userData || {};
        material.userData.brandColor = bgColor;
        // Sync with any panelBack materials that reference this sponsor
        if (material.userData.panelBacks) {
          for (const panelBack of material.userData.panelBacks) {
            panelBack.color.setHex(bgColor);
          }
        }
      }
    });
  }
  
  this._gantryPanelMaterials.set(texturePath, material);
  return material;
}

export function _getSponsorBrandColor(texturePath) {
  // Brand colors extracted from sponsor images
  const brandColors = {
    'petrova': 0x0a1628,
    'nimbus': 0x0a1a3a,
    'chronis': 0x0a3020,
    'velocity': 0xffd200,
    'vortex': 0x0a0a0a,
    'quantum': 0xcc0000,
    'falcon_shield': 0x0a0a0a,
    'skybridge': 0x0a2060,
    'meridian': 0x0a2818,
    'blocksphere': 0x0a0a0a,
  };
  
  const path = texturePath.toLowerCase();
  for (const [brand, color] of Object.entries(brandColors)) {
    if (path.includes(brand)) {
      return color;
    }
  }
  return null;
}

export function _extractTextureBackgroundColor(texture) {
  try {
    const image = texture.image;
    if (!image || !image.width || !image.height) return null;
    
    // Create a temporary canvas to sample the texture
    const canvas = document.createElement('canvas');
    const size = 64; // Small size for performance
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    
    // Draw the image scaled down
    ctx.drawImage(image, 0, 0, size, size);
    
    // Sample pixels from the edges (corners and midpoints) to get background color
    const samples = [];
    const edgeOffset = 2;
    
    // Sample corners and edge midpoints
    const points = [
      [edgeOffset, edgeOffset],
      [size - edgeOffset, edgeOffset],
      [edgeOffset, size - edgeOffset],
      [size - edgeOffset, size - edgeOffset],
      [size / 2, edgeOffset],
      [size / 2, size - edgeOffset],
      [edgeOffset, size / 2],
      [size - edgeOffset, size / 2],
    ];
    
    for (const [x, y] of points) {
      const data = ctx.getImageData(Math.floor(x), Math.floor(y), 1, 1).data;
      // Only include non-transparent pixels
      if (data[3] > 128) {
        samples.push([data[0], data[1], data[2]]);
      }
    }
    
    if (samples.length === 0) return null;
    
    // Average the samples to get dominant background color
    let r = 0, g = 0, b = 0;
    for (const [sr, sg, sb] of samples) {
      r += sr;
      g += sg;
      b += sb;
    }
    r = Math.round(r / samples.length);
    g = Math.round(g / samples.length);
    b = Math.round(b / samples.length);
    
    // Convert to hex
    return (r << 16) | (g << 8) | b;
  } catch (e) {
    // If we can't extract the color (CORS, etc.), return null
    return null;
  }
}

export function _getGantrySponsorTextureVariant(texturePath, zone) {
  if (zone.panel?.sponsor || zone.sponsor) return texturePath;
  const ratio = zone.panel?.textureRatio || zone.textureRatio || '5x1';
  if (!ratio || texturePath.includes(`_${ratio}.`)) return texturePath;
  return texturePath.replace(/\.png$/i, `_${ratio}.png`);
}

export function _createGantryTextTexture(text, background = '#111111') {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = background;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 108px Arial, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, canvas.width / 2, canvas.height / 2);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

export function addRoadwayZone(zone) {
  const roadwayLite = this.track?.trackData?.id === 'miami' || zone.detail === 'lite';
  const basePoints = zone.smooth === 'linear'
    ? this._subdivideRoadwayPoints(
        zone.points || [],
        zone.smoothSegments || 8,
        zone.height || ROADWAY_LAYERS.GROUND_LEVEL
      )
    : zone.smooth
      ? this._smoothRoadwayPoints(
          zone.points || [],
          zone.smoothSegments || 8,
          zone.height || ROADWAY_LAYERS.GROUND_LEVEL
        )
      : zone.points || [];
  const points = this._extendRoadwayPoints(
    basePoints,
    zone.extendStart || 0,
    zone.extendEnd || 0
  );
  if (points.length < 2) return;

  const width = zone.width || 16;
  const y = zone.height || ROADWAY_LAYERS.GROUND_LEVEL;
  const thickness = zone.thickness || 0.45;
  const jointOverlap = zone.jointOverlap ?? 0.8;
  const deckColor = new THREE.Color(zone.color || '#6f6b62');
  const edgeColor = new THREE.Color(zone.edgeColor || '#d7d2c5');
  const roadGeos = [];
  const edgeGeos = [];
  const retainingWallGeos = [];
  const pierGeos = [];
  const retainingRanges = this._getRoadwayRetainingRanges(points, zone.retainingWalls);
  const retainingVisibleRuns = [];
  const segmentStride = roadwayLite ? Math.max(2, zone.detailSegmentStride || 3) : 1;
  
  // Store roadway segments for pier intersection checks
  const roadwaySegments = [];

  let distanceAlong = 0;
  let nextPierDistance = 0;
  for (let i = 0; i < points.length - 1; i += segmentStride) {
    const a = points[i];
    const b = points[Math.min(i + segmentStride, points.length - 1)];
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const ay = a.y ?? y;
    const by = b.y ?? y;
    const dy = by - ay;
    const horizontalLen = Math.sqrt(dx * dx + dz * dz);
    const len = Math.sqrt(dx * dx + dy * dy + dz * dz);
    if (horizontalLen < 0.1 || len < 0.1) continue;
    const midDistance = distanceAlong + horizontalLen * 0.5;
    const retainingRange = retainingRanges.find(range =>
      midDistance >= range.start && midDistance <= range.end
    );
    const hasRetainingWall = Boolean(retainingRange);

    const midX = (a.x + b.x) * 0.5;
    const midZ = (a.z + b.z) * 0.5;
    const midY = (ay + by) * 0.5 + thickness / 2;
    const orientation = new THREE.Quaternion().setFromUnitVectors(
      new THREE.Vector3(1, 0, 0),
      new THREE.Vector3(dx / len, dy / len, dz / len)
    );
    const segmentMatrix = new THREE.Matrix4().compose(
      new THREE.Vector3(midX, midY, midZ),
      orientation,
      new THREE.Vector3(1, 1, 1)
    );
    const segmentLen = len + jointOverlap;

    const deckGeo = new THREE.BoxGeometry(segmentLen, thickness, width);
    deckGeo.applyMatrix4(segmentMatrix);
    roadGeos.push(deckGeo);

    if (zone.rails !== false && !roadwayLite) {
      const railHeight = zone.railHeight || 0.75;
      const railWidth = 0.45;
      for (const side of [-1, 1]) {
        const railGeo = new THREE.BoxGeometry(segmentLen, railHeight, railWidth);
        railGeo.applyMatrix4(new THREE.Matrix4().makeTranslation(
          0,
          thickness / 2 + railHeight / 2,
          side * (width / 2 - railWidth / 2)
        ));
        railGeo.applyMatrix4(segmentMatrix);
        edgeGeos.push(railGeo);
      }
    }

    if (hasRetainingWall) {
      const retainingConfig = retainingRange || this._getRoadwayRetainingConfig(zone.retainingWalls);
      const wallThickness = retainingConfig.thickness || 0.9;
      const wallColor = retainingConfig.color || zone.pierColor || '#777268';
      const wallTrackClearance = retainingConfig.trackClearance || 0;
      const wallHeight = Math.max(0.5, (ay + by) * 0.5);
      const headingMatrix = new THREE.Matrix4().compose(
        new THREE.Vector3(midX, wallHeight / 2, midZ),
        new THREE.Quaternion().setFromUnitVectors(
          new THREE.Vector3(1, 0, 0),
          new THREE.Vector3(dx / horizontalLen, 0, dz / horizontalLen)
        ),
        new THREE.Vector3(1, 1, 1)
      );
      const sides = retainingConfig.sides || [-1, 1];
      const sideX = -dz / horizontalLen;
      const sideZ = dx / horizontalLen;
      for (const side of sides) {
        const offset = side * (width / 2 + wallThickness / 2);
        const wallX = midX + sideX * offset;
        const wallZ = midZ + sideZ * offset;
        if (wallTrackClearance > 0) {
          if (this.track.isOnTrack(wallX, wallZ)) continue;
          if (this.track.getDistanceToTrackEdge(wallX, wallZ) < wallTrackClearance) continue;
          if (this._isPitServiceCorridor(wallX, wallZ, wallTrackClearance)) continue;
        }

        this._recordRetainingVisibleSegment(retainingVisibleRuns, {
          range: retainingRange,
          side,
          start: distanceAlong,
          end: distanceAlong + horizontalLen,
        });

        const wallGeo = new THREE.BoxGeometry(horizontalLen + jointOverlap, wallHeight, wallThickness);
        wallGeo.applyMatrix4(new THREE.Matrix4().makeTranslation(
          0,
          0,
          offset
        ));
        wallGeo.applyMatrix4(headingMatrix);
        wallGeo.userData.color = wallColor;
        retainingWallGeos.push(wallGeo);
      }
    }

    // Store segment for future pier intersection checks
    roadwaySegments.push({
      a: { x: a.x, z: a.z, y: ay },
      b: { x: b.x, z: b.z, y: by },
      width: width,
      minY: Math.min(ay, by),
      maxY: Math.max(ay, by)
    });

    // Auto-detect elevated roadways based on height
    const isElevated = zone.elevated || (ay > 2) || (by > 2) || (y > 2);
    if (isElevated && zone.piers !== false && !hasRetainingWall && !roadwayLite) {
      const pierSpacing = zone.pierSpacing || 65;
      const pierClearance = zone.pierTrackClearance || 15;
      
      // Place piers at regular intervals along the entire roadway
      // Check if we should place piers in this segment based on distanceAlong
      while (nextPierDistance <= distanceAlong + horizontalLen) {
        const t = (nextPierDistance - distanceAlong) / horizontalLen;
        if (t >= 0 && t <= 1) {
          const px = a.x + dx * t;
          const pz = a.z + dz * t;
          const py = ay + dy * t;
          if (!this.track.isOnTrack(px, pz) && 
              this.track.getDistanceToTrackEdge(px, pz) >= pierClearance &&
              !this._isPitServiceCorridor(px, pz, pierClearance) &&
              !this._isUnderRoadway(px, pz, py)) {
            const pierHeight = Math.max(0.5, py);
            const pierGeo = new THREE.BoxGeometry(1.6, pierHeight, 1.6);
            pierGeo.applyMatrix4(new THREE.Matrix4().makeTranslation(px, pierHeight / 2, pz));
            pierGeos.push(pierGeo);
          }
        }
        nextPierDistance += pierSpacing;
      }
    }
    distanceAlong += horizontalLen;
  }

  for (const run of retainingVisibleRuns) {
    const retainingRange = run.range;
    if (retainingRange.capEnds === false) continue;
    const wallThickness = retainingRange.thickness || 0.9;
    const capDepth = retainingRange.capDepth || wallThickness;
    const capClearance = retainingRange.capTrackClearance ?? retainingRange.trackClearance ?? 0;
    for (const dist of [run.start, run.end]) {
      const p = this._getRoadwayPointAtDistance(points, dist, y);
      if (!p) continue;
      const capSideX = -p.dz;
      const capSideZ = p.dx;
      const capOffset = run.side * (width / 2 + wallThickness / 2);
      const capX = p.x + capSideX * capOffset;
      const capZ = p.z + capSideZ * capOffset;
      if (capClearance > 0) {
        if (this.track.isOnTrack(capX, capZ)) continue;
        if (this.track.getDistanceToTrackEdge(capX, capZ) < capClearance) continue;
        if (this._isPitServiceCorridor(capX, capZ, capClearance)) continue;
      }

      const capHeight = Math.max(0.5, p.y);
      const capMatrix = new THREE.Matrix4().compose(
        new THREE.Vector3(capX, capHeight / 2, capZ),
        new THREE.Quaternion().setFromUnitVectors(
          new THREE.Vector3(0, 0, 1),
          new THREE.Vector3(p.dx, 0, p.dz)
        ),
        new THREE.Vector3(1, 1, 1)
      );
      const capGeo = new THREE.BoxGeometry(wallThickness, capHeight, capDepth);
      capGeo.applyMatrix4(capMatrix);
      retainingWallGeos.push(capGeo);
    }
  }

  const merge = (geos, material, castShadow = true) => {
    if (geos.length === 0) return;
    const merged = mergeGeometries(geos, false);
    if (!merged) return;
    const mesh = new THREE.Mesh(merged, material);
    mesh.castShadow = castShadow;
    // Roadways/overpasses span far beyond the sun's 240m shadow frustum
    // (camera-controls.js). With receiveShadow=true the out-of-frustum deck
    // clamps to the shadow-map edge texel and renders pitch black, so leave it
    // off — these decks don't meaningfully receive car shadows anyway.
    mesh.receiveShadow = false;
    this.scene.add(mesh);
    geos.forEach(g => g.dispose());
  };

  merge(roadGeos, new THREE.MeshLambertMaterial({ 
    color: deckColor,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1
  }), false);
  merge(edgeGeos, new THREE.MeshLambertMaterial({ color: edgeColor }), false);
  merge(retainingWallGeos, new THREE.MeshLambertMaterial({
    color: new THREE.Color(
      this._getRoadwayRetainingConfig(zone.retainingWalls).color || zone.pierColor || '#777268'
    ),
    side: THREE.DoubleSide
  }), false);
  merge(pierGeos, new THREE.MeshLambertMaterial({ color: new THREE.Color(zone.pierColor || '#8a867c') }), false);
  
  // Store roadway segments for pier intersection checks with other roadways
  this.roadwaySegments.push(...roadwaySegments);
}

export function _isUnderRoadway(x, z, y) {
  // Check if a point is under any existing roadway (to avoid pier intersections)
  for (const seg of this.roadwaySegments) {
    // Check if point is within segment bounds (with some margin)
    const margin = seg.width / 2 + 2; // 2m margin
    
    // Calculate distance from point to segment line
    const ax = seg.a.x, az = seg.a.z;
    const bx = seg.b.x, bz = seg.b.z;
    const dx = bx - ax, dz = bz - az;
    const lenSq = dx * dx + dz * dz;
    if (lenSq < 0.01) continue;
    
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / lenSq));
    const projX = ax + dx * t;
    const projZ = az + dz * t;
    const distSq = (x - projX) * (x - projX) + (z - projZ) * (z - projZ);
    
    if (distSq <= margin * margin) {
      // Check if roadway is above this point (with 1m clearance)
      const segMinY = Math.min(seg.a.y, seg.b.y);
      if (segMinY > y + 1) {
        return true; // Point is under another roadway
      }
    }
  }
  return false;
}

export function _getRoadwayRetainingConfig(retainingWalls) {
  if (!retainingWalls) return {};
  if (Array.isArray(retainingWalls)) return retainingWalls[0] || {};
  return retainingWalls;
}

export function _recordRetainingVisibleSegment(runs, segment) {
  const last = runs[runs.length - 1];
  if (
    last &&
    last.range === segment.range &&
    last.side === segment.side &&
    Math.abs(last.end - segment.start) < 0.01
  ) {
    last.end = segment.end;
    return;
  }
  runs.push({ ...segment });
}

export function _getRoadwayRetainingRanges(points, retainingWalls) {
  if (!retainingWalls) return [];
  const walls = Array.isArray(retainingWalls) ? retainingWalls : [retainingWalls];
  const cumulative = [0];
  for (let i = 1; i < points.length; i++) {
    cumulative.push(cumulative[i - 1] + Math.hypot(
      points[i].x - points[i - 1].x,
      points[i].z - points[i - 1].z
    ));
  }

  return walls
    .filter(wall => wall.start && wall.end)
    .map(wall => {
      const start = this._projectPointToRoadwayDistance(wall.start, points, cumulative);
      const end = this._projectPointToRoadwayDistance(wall.end, points, cumulative);
      return {
        ...wall,
        start: Math.min(start, end),
        end: Math.max(start, end),
      };
    });
}

export function _projectPointToRoadwayDistance(point, points, cumulative) {
  let bestDistance = 0;
  let bestError = Infinity;
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i];
    const b = points[i + 1];
    const vx = b.x - a.x;
    const vz = b.z - a.z;
    const lenSq = vx * vx + vz * vz || 1;
    const t = Math.max(0, Math.min(1, ((point.x - a.x) * vx + (point.z - a.z) * vz) / lenSq));
    const x = a.x + vx * t;
    const z = a.z + vz * t;
    const error = Math.hypot(point.x - x, point.z - z);
    if (error < bestError) {
      bestError = error;
      bestDistance = cumulative[i] + Math.sqrt(lenSq) * t;
    }
  }
  return bestDistance;
}

export function _getRoadwayPointAtDistance(points, distance, defaultY = 0.08) {
  let distanceAlong = 0;
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i];
    const b = points[i + 1];
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const horizontalLen = Math.sqrt(dx * dx + dz * dz);
    if (horizontalLen < 0.1) continue;
    const nextDistance = distanceAlong + horizontalLen;
    if (distance <= nextDistance || i === points.length - 2) {
      const t = Math.max(0, Math.min(1, (distance - distanceAlong) / horizontalLen));
      return {
        x: a.x + dx * t,
        z: a.z + dz * t,
        y: (a.y ?? defaultY) + ((b.y ?? defaultY) - (a.y ?? defaultY)) * t,
        dx: dx / horizontalLen,
        dz: dz / horizontalLen,
      };
    }
    distanceAlong = nextDistance;
  }
  return null;
}

export function _smoothRoadwayPoints(points, segmentsPerSpan = 8, defaultY = 0.08) {
  if (points.length < 3) return points.map(p => ({ ...p }));

  const curvePoints = points.map(p => new THREE.Vector3(
    p.x,
    p.y ?? defaultY,
    p.z
  ));
  const curve = new THREE.CatmullRomCurve3(curvePoints, false, 'centripetal', 0.5);
  const divisions = Math.max(
    points.length - 1,
    Math.floor((points.length - 1) * segmentsPerSpan)
  );

  return curve.getPoints(divisions).map(p => ({
    x: p.x,
    y: p.y,
    z: p.z,
  }));
}

export function _subdivideRoadwayPoints(points, segmentsPerSpan = 8, defaultY = 0.08) {
  if (points.length < 2) return points.map(p => ({ ...p }));

  const result = [];
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i];
    const b = points[i + 1];
    const steps = Math.max(1, Math.floor(segmentsPerSpan));
    for (let step = 0; step < steps; step++) {
      const t = step / steps;
      result.push({
        x: a.x + (b.x - a.x) * t,
        y: (a.y ?? defaultY) + ((b.y ?? defaultY) - (a.y ?? defaultY)) * t,
        z: a.z + (b.z - a.z) * t,
      });
    }
  }

  const last = points[points.length - 1];
  result.push({
    x: last.x,
    y: last.y ?? defaultY,
    z: last.z,
  });
  return result;
}

export function _extendRoadwayPoints(points, extendStart, extendEnd) {
  const result = points.map(p => ({ ...p }));
  if (result.length < 2) return result;

  const extend = (idx, nextIdx, amount, atStart) => {
    if (!amount) return;
    const p = result[idx];
    const next = result[nextIdx];
    const dx = p.x - next.x;
    const dz = p.z - next.z;
    const len = Math.sqrt(dx * dx + dz * dz) || 1;
    const extended = {
      x: p.x + (dx / len) * amount,
      z: p.z + (dz / len) * amount,
      y: p.y,
    };
    if (atStart) result.unshift(extended);
    else result.push(extended);
  };

  extend(0, 1, extendStart, true);
  extend(result.length - 1, result.length - 2, extendEnd, false);
  return result;
}
