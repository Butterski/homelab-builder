// Package importers reads pasted output of other tools (nmap, Docker Compose,
// OPNsense and pfSense) into plain values. It imports nothing internal.
package importers

import (
	"bytes"
	"encoding/xml"
	"errors"
)

// ScannedHost is one host that an nmap scan found up.
type ScannedHost struct{ IP, MAC, Vendor, Hostname string }

var ErrNotNmap = errors.New("this is not the XML output of nmap -oX")

const maxScannedHosts = 4096

type nmapRun struct {
	XMLName xml.Name   `xml:"nmaprun"`
	Hosts   []nmapHost `xml:"host"`
}

type nmapHost struct {
	Status struct {
		State string `xml:"state,attr"`
	} `xml:"status"`
	Addresses []struct {
		Addr     string `xml:"addr,attr"`
		AddrType string `xml:"addrtype,attr"`
		Vendor   string `xml:"vendor,attr"`
	} `xml:"address"`
	Hostnames []struct {
		Name string `xml:"name,attr"`
	} `xml:"hostnames>hostname"`
}

// ParseNmap reads the hosts that are up from the XML of nmap -oX. A hosthint
// element is ignored.
func ParseNmap(raw []byte) ([]ScannedHost, error) {
	var run nmapRun
	decoder := xml.NewDecoder(bytes.NewReader(raw))
	if err := decoder.Decode(&run); err != nil {
		return nil, ErrNotNmap
	}
	if len(run.Hosts) > maxScannedHosts {
		return nil, errors.New("the scan lists more than 4096 hosts")
	}
	hosts := []ScannedHost{}
	for _, h := range run.Hosts {
		if h.Status.State != "up" {
			continue
		}
		var host ScannedHost
		for _, address := range h.Addresses {
			switch address.AddrType {
			case "ipv4":
				if host.IP == "" {
					host.IP = address.Addr
				}
			case "mac":
				host.MAC, host.Vendor = address.Addr, address.Vendor
			}
		}
		if host.IP == "" {
			continue
		}
		if len(h.Hostnames) > 0 {
			host.Hostname = h.Hostnames[0].Name
		}
		hosts = append(hosts, host)
	}
	if len(hosts) == 0 {
		return nil, errors.New("the scan found no host that is up")
	}
	return hosts, nil
}
