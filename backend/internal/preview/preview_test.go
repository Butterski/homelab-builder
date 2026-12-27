package preview

import (
	"bytes"
	"image/color"
	"image/png"
	"strings"
	"testing"
)

func TestRenderDecodesTo1200x630(t *testing.T) {
	data, err := Render(Picture{
		Title:    strings.Repeat("A very long build name ", 10),
		Subtitle: "3 devices · 2 connections · 1 services",
		Boxes: []Box{
			{X: 0, Y: 0, W: 200, H: 80, Color: color.RGBA{0xa8, 0x55, 0xf7, 0xff}},
			{X: 3000, Y: 900, W: 200, H: 80, Color: color.RGBA{0x3b, 0x82, 0xf6, 0xff}},
		},
		Lines: []Line{{X1: 100, Y1: 40, X2: 3100, Y2: 940}},
	})
	if err != nil {
		t.Fatalf("render: %v", err)
	}
	img, err := png.Decode(bytes.NewReader(data))
	if err != nil {
		t.Fatalf("decode: %v", err)
	}
	if b := img.Bounds(); b.Dx() != 1200 || b.Dy() != 630 {
		t.Fatalf("size %dx%d, want 1200x630", b.Dx(), b.Dy())
	}
}
