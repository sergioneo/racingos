#!/usr/bin/env python3
"""
Adjust sponsor logo aspect ratios by extending the background.

Keeps the logo at its original size and extends the background color
to achieve the target aspect ratio.
"""

from PIL import Image
import os
import sys


def get_background_color(img):
    """Sample the corner pixel to get the background color."""
    # Sample from top-left corner (should be background)
    return img.getpixel((0, 0))


def adjust_aspect_ratio(
    input_path,
    output_path,
    target_ratio=None,
    target_width=None,
    target_height=None,
    background_color=None,
):
    """
    Adjust image aspect ratio by extending background.

    Args:
        input_path: Path to input image
        output_path: Path to output image
        target_ratio: Target width/height ratio (e.g., 4.0 for 4:1)
        target_width: Target width in pixels (alternative to ratio)
        target_height: Target height in pixels (alternative to ratio)
        background_color: RGB tuple or None to auto-detect from corners
    """
    img = Image.open(input_path).convert("RGB")
    orig_width, orig_height = img.size

    # Determine target dimensions
    if target_width and target_height:
        new_width, new_height = target_width, target_height
    elif target_ratio:
        # Keep the larger dimension and adjust the other
        orig_ratio = orig_width / orig_height

        if target_ratio > orig_ratio:
            # Need wider image (extend horizontally)
            new_width = int(orig_height * target_ratio)
            new_height = orig_height
        else:
            # Need taller image (extend vertically)
            new_width = orig_width
            new_height = int(orig_width / target_ratio)
    else:
        raise ValueError(
            "Must specify either target_ratio or target_width+target_height"
        )

    # Ensure new dimensions are at least as large as original
    new_width = max(new_width, orig_width)
    new_height = max(new_height, orig_height)

    # Get background color
    if background_color is None:
        background_color = get_background_color(img)

    # Create new image with background color
    new_img = Image.new("RGB", (new_width, new_height), background_color)

    # Calculate position to center the original image
    x_offset = (new_width - orig_width) // 2
    y_offset = (new_height - orig_height) // 2

    # Paste original image onto new canvas
    new_img.paste(img, (x_offset, y_offset))

    # Save
    new_img.save(output_path, "PNG")
    print(
        f"Created: {output_path} ({orig_width}x{orig_height} -> {new_width}x{new_height}, ratio: {new_width / new_height:.2f})"
    )

    return new_width, new_height


def main():
    import argparse

    parser = argparse.ArgumentParser(description="Adjust sponsor logo aspect ratios")
    parser.add_argument(
        "--ratio", type=float, help="Target width/height ratio (e.g., 4.0 for 4:1)"
    )
    parser.add_argument("--width", type=int, help="Target width in pixels")
    parser.add_argument("--height", type=int, help="Target height in pixels")
    parser.add_argument("--input", type=str, help="Input file or directory")
    parser.add_argument("--output", type=str, help="Output file or directory")
    parser.add_argument(
        "--suffix",
        type=str,
        default="_adjusted",
        help="Suffix for output files (default: _adjusted)",
    )

    args = parser.parse_args()

    # Default to 4:1 ratio and process all sponsors if no args
    if not args.ratio and not args.width and not args.input:
        args.ratio = 4.0
        args.input = "/Users/sergioy/f1-simulator-3d/textures/sponsors"
        args.output = "/Users/sergioy/f1-simulator-3d/textures/sponsors"

    if not args.ratio and not (args.width and args.height):
        parser.error("Must specify --ratio or both --width and --height")

    # Process single file or directory
    if args.input and os.path.isfile(args.input):
        files = [args.input]
        output_dir = args.output if args.output else os.path.dirname(args.input)
    else:
        # Process all PNG files in directory (exclude already-adjusted files)
        input_dir = args.input if args.input else "."
        files = [
            os.path.join(input_dir, f)
            for f in os.listdir(input_dir)
            if f.lower().endswith(".png")
            and "_adjusted" not in f
            and "_4x1" not in f
            and "_3x1" not in f
            and "_5x1" not in f
            and "_16x9" not in f
            and "_2x1" not in f
        ]
        output_dir = args.output if args.output else input_dir

    os.makedirs(output_dir, exist_ok=True)

    for filepath in files:
        filename = os.path.basename(filepath)
        name, ext = os.path.splitext(filename)

        if args.output and os.path.isfile(args.input):
            output_path = args.output
        else:
            output_path = os.path.join(output_dir, f"{name}{args.suffix}{ext}")

        adjust_aspect_ratio(
            filepath,
            output_path,
            target_ratio=args.ratio,
            target_width=args.width,
            target_height=args.height,
        )


if __name__ == "__main__":
    main()
