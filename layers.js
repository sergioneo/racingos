// Surface and Object Layering System
// Defines standardized y-positions (heights) for all track surfaces and objects
// to prevent z-fighting and ensure consistent visual layering

export const SURFACE_LAYERS = {
  // Ground level surfaces (y-position in meters)
  // Lower values = lower in the scene
  WORLD_GROUND: 0.000,      // Base terrain, grass, dirt - foundation layer
  GRAVEL_TRAP: 0.005,       // Gravel traps slightly above ground
  ASPHALT_RUNOFF: 0.008,    // Asphalt runoff areas
  TRACK_ASPHALT: 0.015,     // Main track surface
  KERBS: 0.020,             // Curbs slightly above track
  ROAD_MARKINGS: 0.025,     // Paint lines, grid markings on track
  DRAIN_COVERS: 0.030,      // Drain covers, manhole covers
  START_BOXES: 0.035,       // Grid box markings (highest track surface)
};

export const BARRIER_LAYERS = {
  // Barrier base positions (y-position)
  // All barriers sit on ground level
  TECPRO_BASE: 0.0,         // SafeBarrier blocks
  TIRE_WALL_BASE: 0.0,      // Tire walls
  GUARDRAIL_BASE: 0.0,      // Guardrails
  CONCRETE_WALL_BASE: 0.0,  // Concrete walls
  CATCH_FENCE_BASE: 0.0,    // Catch fence posts
  WALL_BASE: 0.0,           // Generic walls
};

export const ADVERTISING_LAYERS = {
  // Advertising and sponsor elements
  SPONSOR_BOARD_GROUND: 0.0,    // Ground-mounted sponsor boards
  ADVERTISING_PANEL: 0.5,       // Panels on barriers (height varies by context)
  LED_PANEL: 0.5,               // LED screens
  BANNER_LOW: 2.0,              // Low hanging banners
  BANNER_HIGH: 4.0,             // High banners
  SPONSOR_BOARD_WALL: 1.2,      // Wall-mounted boards (typical height)
};

export const STRUCTURE_LAYERS = {
  // Large structures and gantries
  GANTRY_FOOTING: 0.0,          // Gantry base on ground
  GANTRY_DECK: 7.0,             // Gantry bridge deck (minimum clearance)
  BRIDGE_DECK: 7.0,             // Bridge roadway
  OVERPASS_LOW: 10.0,           // Low overpasses
  OVERPASS_MEDIUM: 15.0,        // Medium overpasses  
  OVERPASS_HIGH: 20.0,          // High overpasses
  BUILDING_BASE: 0.0,           // Buildings sit on ground
  GRANDSTAND_BASE: 0.0,         // Grandstands on ground
};

export const ROADWAY_LAYERS = {
  // Elevated roadways and highways
  GROUND_NEAR_TRACK: 0.02,     // Ground-level roads near circuit (just above track)
  GROUND_LEVEL: 0.08,          // Standard ground-level roads
  ELEVATED_LOW: 5.0,           // Low elevated sections (5m)
  ELEVATED_MEDIUM: 10.0,       // Medium elevated (10m)
  ELEVATED_HIGH: 15.0,         // High elevated (15m)
  ELEVATED_VERY_HIGH: 20.0,    // Very high sections (20m+)
};

export const OBJECT_LAYERS = {
  // Trackside objects and props
  MARSHAL_POST: 0.0,            // Marshal posts on ground
  LIGHT_PANEL: 0.0,             // Starting light panels
  CAMERA_MOUNT: 0.0,            // TV camera mounts
  SIGNAGE: 0.0,                 // Distance signs, info signs
  CONE: 0.0,                    // Traffic cones
  TYRE_STACK: 0.0,              // Tyre stacks
};

export const PIER_LAYERS = {
  // Support piers for elevated structures
  PIER_BASE: 0.0,               // Pier foundation on ground
};

// Helper function to get layer value with optional offset
export function getLayer(baseLayer, offset = 0) {
  return baseLayer + offset;
}

// Validation function to check if layering is correct
export function validateLayering() {
  const allLayers = {
    ...SURFACE_LAYERS,
    ...BARRIER_LAYERS,
    ...ADVERTISING_LAYERS,
    ...STRUCTURE_LAYERS,
    ...ROADWAY_LAYERS,
    ...OBJECT_LAYERS,
    ...PIER_LAYERS,
  };
  
  const sorted = Object.entries(allLayers).sort((a, b) => a[1] - b[1]);
  console.log('Layer ordering (lowest to highest):');
  sorted.forEach(([name, value]) => {
    console.log(`  ${value.toFixed(3)}m: ${name}`);
  });
  
  return sorted;
}
