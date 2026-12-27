// Package preview draws the link preview of a build: a 1200×630 PNG with its
// title, a subtitle and its diagram in miniature.
package preview

import (
	"bytes"
	"image"
	"image/color"
	"image/draw"
	"image/png"
	"math"
	"sync"

	"golang.org/x/image/font"
	"golang.org/x/image/font/gofont/gobold"
	"golang.org/x/image/font/gofont/goregular"
	"golang.org/x/image/font/opentype"
	"golang.org/x/image/math/fixed"
	"golang.org/x/image/vector"
)

const (
	Width  = 1200
	Height = 630
)

type Box struct {
	X, Y, W, H float64
	Color      color.RGBA
}

type Line struct{ X1, Y1, X2, Y2 float64 }

type Picture struct {
	Title, Subtitle string
	Boxes           []Box
	Lines           []Line
}

var (
	background = color.RGBA{0x0f, 0x17, 0x2a, 0xff}
	titleInk   = color.RGBA{0xf8, 0xfa, 0xfc, 0xff}
	subInk     = color.RGBA{0x94, 0xa3, 0xb8, 0xff}
	lineInk    = color.RGBA{0x47, 0x55, 0x69, 0xff}
	brandInk   = color.RGBA{0x64, 0x74, 0x8b, 0xff}
)

// The diagram area.
const (
	areaX1, areaY1 = 48.0, 160.0
	areaX2, areaY2 = 1152.0, 590.0
)

var (
	fontsOnce             sync.Once
	fontsErr              error
	boldFont, regularFont *opentype.Font
)

func loadFonts() error {
	fontsOnce.Do(func() {
		if boldFont, fontsErr = opentype.Parse(gobold.TTF); fontsErr != nil {
			return
		}
		regularFont, fontsErr = opentype.Parse(goregular.TTF)
	})
	return fontsErr
}

func face(f *opentype.Font, size float64) (font.Face, error) {
	return opentype.NewFace(f, &opentype.FaceOptions{Size: size, DPI: 72, Hinting: font.HintingFull})
}

// Render draws p as a PNG.
func Render(p Picture) ([]byte, error) {
	if err := loadFonts(); err != nil {
		return nil, err
	}
	img := image.NewRGBA(image.Rect(0, 0, Width, Height))
	draw.Draw(img, img.Bounds(), &image.Uniform{background}, image.Point{}, draw.Src)

	title, err := face(boldFont, 44)
	if err != nil {
		return nil, err
	}
	defer title.Close()
	sub, err := face(regularFont, 24)
	if err != nil {
		return nil, err
	}
	defer sub.Close()
	brand, err := face(regularFont, 18)
	if err != nil {
		return nil, err
	}
	defer brand.Close()

	drawText(img, title, titleInk, fitText(title, p.Title, 1104), 48, 84)
	drawText(img, sub, subInk, fitText(sub, p.Subtitle, 1104), 48, 124)
	drawDiagram(img, p)
	brandText := "HLBuilder"
	w := font.MeasureString(brand, brandText).Round()
	drawText(img, brand, brandInk, brandText, 1152-w, 616)

	var out bytes.Buffer
	if err := png.Encode(&out, img); err != nil {
		return nil, err
	}
	return out.Bytes(), nil
}

// fitText cuts s with an ellipsis until it fits maxWidth pixels.
func fitText(f font.Face, s string, maxWidth int) string {
	limit := fixed.I(maxWidth)
	if font.MeasureString(f, s) <= limit {
		return s
	}
	runes := []rune(s)
	for len(runes) > 0 {
		runes = runes[:len(runes)-1]
		cut := string(runes) + "…"
		if font.MeasureString(f, cut) <= limit {
			return cut
		}
	}
	return ""
}

func drawText(img *image.RGBA, f font.Face, ink color.RGBA, s string, x, y int) {
	d := font.Drawer{Dst: img, Src: &image.Uniform{ink}, Face: f, Dot: fixed.P(x, y)}
	d.DrawString(s)
}

func drawDiagram(img *image.RGBA, p Picture) {
	if len(p.Boxes) == 0 {
		return
	}
	minX, minY := math.Inf(1), math.Inf(1)
	maxX, maxY := math.Inf(-1), math.Inf(-1)
	for _, b := range p.Boxes {
		minX, minY = math.Min(minX, b.X), math.Min(minY, b.Y)
		maxX, maxY = math.Max(maxX, b.X+b.W), math.Max(maxY, b.Y+b.H)
	}
	w, h := maxX-minX, maxY-minY
	scale := 1.0
	if w > 0 {
		scale = math.Min(scale, (areaX2-areaX1)/w)
	}
	if h > 0 {
		scale = math.Min(scale, (areaY2-areaY1)/h)
	}
	// Centre the fitted diagram in the area.
	offX := areaX1 + ((areaX2-areaX1)-w*scale)/2
	offY := areaY1 + ((areaY2-areaY1)-h*scale)/2
	tx := func(x float64) float64 { return offX + (x-minX)*scale }
	ty := func(y float64) float64 { return offY + (y-minY)*scale }

	if len(p.Lines) > 0 {
		r := vector.NewRasterizer(Width, Height)
		for _, l := range p.Lines {
			strokeLine(r, tx(l.X1), ty(l.Y1), tx(l.X2), ty(l.Y2), 2)
		}
		r.Draw(img, img.Bounds(), &image.Uniform{lineInk}, image.Point{})
	}
	for _, b := range p.Boxes {
		x1, y1 := int(math.Round(tx(b.X))), int(math.Round(ty(b.Y)))
		x2, y2 := int(math.Round(tx(b.X+b.W))), int(math.Round(ty(b.Y+b.H)))
		if x2 <= x1 {
			x2 = x1 + 1
		}
		if y2 <= y1 {
			y2 = y1 + 1
		}
		rect := image.Rect(x1, y1, x2, y2)
		draw.Draw(img, rect, &image.Uniform{lighter(b.Color)}, image.Point{}, draw.Src)
		if inner := rect.Inset(1); !inner.Empty() {
			draw.Draw(img, inner, &image.Uniform{b.Color}, image.Point{}, draw.Src)
		}
	}
}

// strokeLine adds a line of the given width as a filled quadrilateral.
func strokeLine(r *vector.Rasterizer, x1, y1, x2, y2, width float64) {
	dx, dy := x2-x1, y2-y1
	length := math.Hypot(dx, dy)
	if length == 0 {
		return
	}
	nx, ny := -dy/length*width/2, dx/length*width/2
	r.MoveTo(float32(x1+nx), float32(y1+ny))
	r.LineTo(float32(x2+nx), float32(y2+ny))
	r.LineTo(float32(x2-nx), float32(y2-ny))
	r.LineTo(float32(x1-nx), float32(y1-ny))
	r.ClosePath()
}

// lighter moves each channel 25 % of the way to white.
func lighter(c color.RGBA) color.RGBA {
	up := func(v uint8) uint8 { return v + uint8((255-int(v))/4) }
	return color.RGBA{up(c.R), up(c.G), up(c.B), 0xff}
}
