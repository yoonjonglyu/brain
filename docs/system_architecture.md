# System Architecture Specification

## 1. Overview
This document outlines the high-level architecture for the 3D Vampire Survivors-style game. The architecture is designed for high performance, scalability (handling 1000+ entities), and modularity using an **Entity Component System (ECS)** pattern.

## 2. Core Architectural Pattern: ECS
To handle the massive number of enemies, projectiles, and items, we will use an ECS architecture to decouple data from logic.

### 2.1 Entities
- A unique identifier (UUID or integer) representing a game object (Player, Enemy, Bullet, XP Gem).

### 2.2 Components (Data Only)
- `TransformComponent`: position, rotation, scale.
- `VelocityComponent`: linear and angular velocity.
- `HealthComponent`: current/max HP, invulnerability frames.
- `CollisionComponent`: bounding box/sphere data, collision layer.
- `RenderComponent`: reference to Three.js Mesh/Material.
- `AIComponent`: state machine data (target, behavior type).
- `WeaponComponent`: cooldown, damage, projectile type.

### 2.3 Systems (Logic Only)
- `MovementSystem`: Updates `Transform` based on `Velocity`.
- `CollisionSystem`: Detects intersections and triggers events.
- `AISystem`: Updates `AIComponent` and `Velocity` based on enemy logic.
- `RenderSystem`: Syncs `Transform` data to Three.js `Mesh` objects.
- `CombatSystem`: Handles damage application and death logic.

## 3. Module Breakdown

### 3.1 Core Engine Module
- **Game Loop**: Manages the `requestAnimationFrame` loop, delta time calculation, and fixed-step physics updates.
- **Time Manager**: Handles game pausing, slow-motion effects, and deterministic simulation.
- **ECS Orchestrator**: Manages entity lifecycle and system execution order.

### 3.2 Rendering Module (Three.js Wrapper)
- **Scene Manager**: Manages the Three.js scene, camera, and lighting.
- **Asset Loader**: Asynchronous loading of GLTF models, textures, and sounds.
- **Post-Processing Pipeline**: Bloom (for magic effects), SSAO, and color grading.

### 3.3 Gameplay Module
- **Spawner System**: Manages enemy waves based on difficulty curves (time-based).
- **Ability/Weapon System**: Logic for auto-firing weapons, area-of-effect (AoE) attacks, and upgrades.
- **Progression System**: XP collection, leveling up, and skill selection UI.

### 3.4 Input Module
- **Input Mapper**: Maps hardware input (WASD, Arrows, Gamepad) to abstract game actions (MoveUp, MoveDown, etc.).

### 3.5 UI/HUD Module
- **Overlay Manager**: Manages 2D HTML/CSS or Three.js Sprite-based UI (Health bar, XP bar, Kill count).

## 4. Data Flow
1. **Input** $\rightarrow$ Update `Velocity` in `PlayerEntity`.
2. **Systems Update** $\rightarrow$ `MovementSystem` updates `Transform` $\rightarrow$ `CollisionSystem` checks for hits.
3. **Logic Update** $\rightarrow$ `CombatSystem` reduces `Health` $\rightarrow$ `SpawnerSystem` creates new entities.
4. **Render** $\rightarrow$ `RenderSystem` updates Three.js Mesh positions $\rightarrow$ Frame is drawn.

## 5. Performance Targets
- **Target FPS**: 60 FPS on mid-range hardware.
- **Entity Limit**: 1,000+ active entities.
- **Optimization Strategy**: Object pooling for projectiles and enemies, InstancedMesh for repetitive environmental assets/particles.