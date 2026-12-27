package services

import (
	"errors"
	"fmt"
	"math"
	"regexp"
)

// ErrInvalidPreferences marks a preference value HLBuilder reads that is out of shape.
// maxEnergyRate caps energy.rate per kWh; it fits every offered currency (JPY is about 31).
const maxEnergyRate = 100

var ErrInvalidPreferences = errors.New("invalid preferences")

var currencyCode = regexp.MustCompile(`^[A-Z]{3}$`)

// normalizeUserPreferences validates the keys HLBuilder reads: energy
// {rate: 0..10 finite number, currency: ^[A-Z]{3}$} and interface_mode
// (simple | full). Other keys are left as they are.
func normalizeUserPreferences(prefs map[string]any) error {
	if raw, ok := prefs["energy"]; ok && raw != nil {
		energy, ok := raw.(map[string]any)
		if !ok {
			return fmt.Errorf("%w: energy must be an object", ErrInvalidPreferences)
		}
		rate, ok := energy["rate"].(float64)
		if !ok || math.IsNaN(rate) || math.IsInf(rate, 0) || rate < 0 || rate > maxEnergyRate {
			return fmt.Errorf("%w: energy.rate must be between 0 and %d", ErrInvalidPreferences, maxEnergyRate)
		}
		currency, ok := energy["currency"].(string)
		if !ok || !currencyCode.MatchString(currency) {
			return fmt.Errorf("%w: energy.currency must be a three-letter code such as EUR", ErrInvalidPreferences)
		}
	}
	if raw, ok := prefs["interface_mode"]; ok && raw != nil {
		if mode, _ := raw.(string); mode != "simple" && mode != "full" {
			return fmt.Errorf("%w: interface_mode must be simple or full", ErrInvalidPreferences)
		}
	}
	return nil
}
