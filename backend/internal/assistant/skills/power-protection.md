name: power-protection
title: Power protection
description: Size a UPS and PDU for the build and cable power from socket to input, with dual power supplies on separate sources.
---
Use this when the user asks about a UPS, power cuts or power draw.

1. Read the build and add up power_draw of the devices to protect (the build's total power is a guide).
2. UPS size: its real capacity in watts is details.capacity_w, or about 60% of details.capacity_va. Pick a UPS that carries the load at no more than 80%. Give it details.outlets for every device it feeds.
3. When there are more devices than UPS sockets, add a pdu (details.outlets, details.amps) and plug it into the UPS.
4. Power cables: connect with connection_type power from the ups or pdu to the device. The cable runs from a socket to one of the device's power inputs; it takes no network port.
5. A device with two power supplies (details.psu_count 2) should be fed from two different sources, for example the UPS and a power_outlet, so one failure does not take it down.
6. For a gaming build, set details.circuit on each device to the circuit of the plan it is plugged into.
7. One propose_changes call. Then say the load as a share of the UPS capacity and the rough runtime class (minutes, not hours).
