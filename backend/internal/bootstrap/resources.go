package bootstrap

import (
	"errors"
	"fmt"
)

type ownedResource struct {
	name  string
	close func() error
}

// resourceStack serves both failed assembly and normal shutdown, in reverse acquisition order.
type resourceStack []ownedResource

func (s *resourceStack) add(name string, close func() error) {
	*s = append(*s, ownedResource{name: name, close: close})
}

func (s *resourceStack) close() error {
	var failures []error
	for i := len(*s) - 1; i >= 0; i-- {
		resource := (*s)[i]
		if err := resource.close(); err != nil {
			failures = append(failures, fmt.Errorf("%s：%w", resource.name, err))
		}
	}
	*s = nil
	return errors.Join(failures...)
}
