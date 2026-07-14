import { FlagController } from './flag-controller.js';

// RaceDirector extends FlagController so all existing game.flagController
// call sites continue to work without changes.
export class RaceDirector extends FlagController {
  constructor(game) {
    super(game);
  }

  // Override update to accept dt for future extensions (safety car, VSC).
  // FlagController.update() takes no arguments so we just call super.
  update(dt) {
    super.update();
  }
}
