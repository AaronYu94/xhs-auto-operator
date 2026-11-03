package main

import "sort"

// Only observed message-change fields establish new pending work. Last-message
// time ranks candidates; it is never used as a message's ingestion timestamp.
type discoveryStamp struct {
	Signature  string `json:"signature"`
	Rank       int64  `json:"rank"`
	Generation int64  `json:"generation"`
}
type scheduledPeer struct{ peer, lane string }
type seedWindow struct {
	floors  seedFloors
	backlog []string
}

func selectScheduledBatch(c *cache, targets, active []string, limit int) []scheduledPeer {
	return scheduleInboxPeers(c, targets, active, limit, nil)
}

func discoveryBacklog(c *cache, window *seedWindow) []string {
	discovered := []string{}
	for _, peer := range c.DiscoveredPeers {
		if _, isSeed := window.floors[peer]; !isSeed {
			discovered = append(discovered, peer)
		}
	}
	return discovered
}

func scheduleInboxPeers(c *cache, targets, active []string, limit int, window *seedWindow) []scheduledPeer {
	if limit <= 0 {
		return nil
	}
	allowed := map[string]bool{}
	for _, p := range targets {
		allowed[p] = true
	}
	filtered := []string{}
	for _, p := range active {
		if allowed[p] {
			filtered = append(filtered, p)
		}
	}
	active = orderedUniquePeers(filtered)
	recent := []string{}
	for p := range c.PendingRecent {
		if allowed[p] {
			recent = append(recent, p)
		}
	}
	sort.Slice(recent, func(i, j int) bool {
		a, b := c.PendingRecent[recent[i]], c.PendingRecent[recent[j]]
		if a.Generation != b.Generation {
			return a.Generation > b.Generation
		}
		if a.Rank != b.Rank {
			return a.Rank > b.Rank
		}
		return recent[i] < recent[j]
	})
	queues := [][]string{selectBatch(active, c.NextActive, len(active)), recent, selectBatch(targets, c.NextPeer, len(targets))}
	names := []string{"active", "recent", "backlog"}
	seedBacklog := []string{}
	preferDiscovery := c.PreferDiscoveryBacklog
	if window != nil {
		// Application keyset order is authoritative for both known lanes.
		queues[0] = active
		discovered := discoveryBacklog(c, window)
		queues[2] = selectBatch(discovered, c.NextPeer, len(discovered))
		seedBacklog = window.backlog
	}
	used := map[string]bool{}
	out := []scheduledPeer{}
	start := 0
	if limit < 3 {
		start = c.NextLane % 3
	}
	for len(out) < limit {
		added := false
		for n := 0; n < 3 && len(out) < limit; n++ {
			lane := (start + n) % 3
			for len(queues[lane]) > 0 && used[queues[lane][0]] {
				queues[lane] = queues[lane][1:]
			}
			if lane == 2 && window != nil {
				for len(seedBacklog) > 0 && used[seedBacklog[0]] {
					seedBacklog = seedBacklog[1:]
				}
				if len(seedBacklog) > 0 && (!preferDiscovery || len(queues[lane]) == 0) {
					peer := seedBacklog[0]
					seedBacklog = seedBacklog[1:]
					used[peer], added, preferDiscovery = true, true, true
					out = append(out, scheduledPeer{peer, "seed_backlog"})
					continue
				}
				preferDiscovery = false
			}
			if len(queues[lane]) == 0 {
				continue
			}
			peer := queues[lane][0]
			queues[lane] = queues[lane][1:]
			used[peer] = true
			added = true
			out = append(out, scheduledPeer{peer, names[lane]})
		}
		if !added {
			break
		}
	}
	return out
}
func advanceScheduled(c *cache, targets, active []string, selected scheduledPeer) {
	advanceInboxSchedule(c, targets, active, selected, nil)
}

func advanceInboxSchedule(c *cache, targets, active []string, selected scheduledPeer, window *seedWindow) {
	switch selected.lane {
	case "active":
		if window == nil {
			tmp := cache{NextPeer: c.NextActive}
			advancePeer(&tmp, active, selected.peer)
			c.NextActive = tmp.NextPeer
		}
	case "backlog":
		if window != nil {
			targets = discoveryBacklog(c, window)
			c.PreferDiscoveryBacklog = false
		}
		advancePeer(c, targets, selected.peer)
	case "seed_backlog":
		c.PreferDiscoveryBacklog = true
	}
	delete(c.PendingRecent, selected.peer)
	c.NextLane = (c.NextLane + 1) % 3
}

func mergeDiscoveryEvidence(c *cache, candidates []string, stamps map[string]discoveryStamp) {
	if c.DiscoveryStamps == nil {
		c.DiscoveryStamps = map[string]discoveryStamp{}
	}
	if c.PendingRecent == nil {
		c.PendingRecent = map[string]discoveryStamp{}
	}
	c.DiscoveryGeneration++
	known := map[string]bool{}
	for _, p := range c.DiscoveredPeers {
		known[p] = true
	}
	for _, p := range normalizedPeers(candidates) {
		if !uidPattern.MatchString(p) || p == c.SenderUID {
			continue
		}
		previous := c.DiscoveryStamps[p]
		observed, hasStamp := stamps[p]
		changed := !known[p] || (hasStamp && observed.Signature != "" && observed.Signature != previous.Signature)
		if !hasStamp {
			observed = previous
		}
		if changed {
			observed.Generation = c.DiscoveryGeneration
			c.PendingRecent[p] = observed
		}
		if hasStamp || changed {
			c.DiscoveryStamps[p] = observed
		}
		known[p] = true
	}
	all := []string{}
	for p := range known {
		all = append(all, p)
	}
	// A bounded cache cannot permanently exclude a new recent arrival. Retain
	// strongest observed recency first, then newest discovery/change generation.
	sort.Slice(all, func(i, j int) bool {
		a, b := c.DiscoveryStamps[all[i]], c.DiscoveryStamps[all[j]]
		freshA, freshB := a.Generation == c.DiscoveryGeneration, b.Generation == c.DiscoveryGeneration
		if freshA != freshB {
			return freshA
		}
		if a.Rank != b.Rank {
			return a.Rank > b.Rank
		}
		if a.Generation != b.Generation {
			return a.Generation > b.Generation
		}
		return all[i] < all[j]
	})
	if len(all) > maxDiscoveredPeers {
		for _, p := range all[maxDiscoveredPeers:] {
			delete(c.DiscoveryStamps, p)
			delete(c.PendingRecent, p)
		}
		all = all[:maxDiscoveredPeers]
	}
	sort.Strings(all)
	c.DiscoveredPeers = all
}
